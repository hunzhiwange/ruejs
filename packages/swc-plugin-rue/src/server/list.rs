use super::*;

impl ServerTransform {
    pub(super) fn list(&mut self, call: CallExpr, stmts: &mut Vec<Stmt>) {
        let Callee::Expr(callee) = call.callee else { unreachable!() };
        let Expr::Member(member) = *callee else { unreachable!() };
        let Some(arg) = call.args.first() else {
            panic!("Rue SSR/claim list requires a row function")
        };
        let Expr::Arrow(row) = arg.expr.as_ref() else {
            panic!("Rue SSR/claim list requires an inline row factory")
        };
        let mut row_body = (*row.body).clone();

        let id = self.id();

        let mut reads = std::collections::HashMap::new();
        let mut params = Vec::new();
        struct RowNames(std::collections::HashSet<String>);
        impl Visit for RowNames {
            fn visit_ident(&mut self, ident: &Ident) {
                self.0.insert(ident.sym.to_string());
            }
        }
        let mut used = RowNames(std::collections::HashSet::new());
        row_body.visit_with(&mut used);
        for (index, pattern) in row.params.iter().enumerate() {
            let mut local = format!("_$rowArg{index}");
            while used.0.contains(&local) {
                local.push('_');
            }
            used.0.insert(local.clone());
            let name = crate::emit::ident(&local);
            let getter = call_ident(name.sym.as_ref(), vec![]);
            collect_row_pattern_reads(pattern, getter, &mut reads);
            params.push(Pat::Ident(BindingIdent { id: name, type_ann: None }));
        }
        let mut key_name = String::from("_$rowKey");
        while used.0.contains(&key_name) {
            key_name.push('_');
        }
        let key = crate::emit::ident(&key_name);
        let mut prop_reads = PlanPropReads(reads);
        row_body.visit_mut_with(&mut prop_reads);
        let row_factory_body = match row_body {
            BlockStmtOrExpr::Expr(body) => {
                BlockStmtOrExpr::Expr(Box::new(self.row_result(*body, &key)))
            }
            BlockStmtOrExpr::BlockStmt(mut block) => {
                block.visit_mut_with(&mut ServerListBlockReturns { transform: self, key: &key });
                block.stmts.push(Stmt::Return(ReturnStmt {
                    span: DUMMY_SP,
                    arg: Some(Box::new(row_tuple(self.plan(vec![]), None))),
                }));
                BlockStmtOrExpr::BlockStmt(block)
            }
        };

        let factory = self.arrow(params, row_factory_body, false);
        stmts.push(
            self.instruction("List", vec![Self::context(), id, self.getter(*member.obj), factory]),
        );
    }

    // Capture the selected key once, including when a component reads it as a prop.
    fn row_result(&mut self, mut result: Expr, key: &Ident) -> Expr {
        let Some(value) = list_row_key(&mut result, key) else {
            return row_tuple(self.expression_plan(result), None);
        };
        let tuple = row_tuple(self.expression_plan(result), Some(Expr::Ident(key.clone())));
        let capture = self.arrow(
            vec![Pat::Ident(key.clone().into())],
            BlockStmtOrExpr::Expr(Box::new(tuple)),
            false,
        );
        Expr::Call(CallExpr {
            span: DUMMY_SP,
            ctxt: SyntaxContext::empty(),
            callee: Callee::Expr(Box::new(Expr::Paren(ParenExpr {
                span: DUMMY_SP,
                expr: Box::new(capture),
            }))),
            args: vec![value.into()],
            type_args: None,
        })
    }
}

fn row_tuple(plan: Expr, key: Option<Expr>) -> Expr {
    let mut elems = vec![Some(plan.into())];
    if let Some(key) = key {
        elems.push(Some(key.into()));
    }
    Expr::Array(ArrayLit { span: DUMMY_SP, elems })
}

fn list_row_key(expression: &mut Expr, key: &Ident) -> Option<Expr> {
    let element = match expression {
        Expr::Paren(value) => return list_row_key(value.expr.as_mut(), key),
        Expr::TsAs(value) => return list_row_key(value.expr.as_mut(), key),
        Expr::TsTypeAssertion(value) => return list_row_key(value.expr.as_mut(), key),
        Expr::TsNonNull(value) => return list_row_key(value.expr.as_mut(), key),
        Expr::TsSatisfies(value) => return list_row_key(value.expr.as_mut(), key),
        Expr::JSXElement(element) => element,
        _ => return None,
    };
    element.opening.attrs.iter_mut().find_map(|attr| match attr {
        JSXAttrOrSpread::JSXAttr(JSXAttr {
            name: JSXAttrName::Ident(name),
            value:
                Some(JSXAttrValue::JSXExprContainer(JSXExprContainer {
                    expr: JSXExpr::Expr(value),
                    ..
                })),
            ..
        }) if name.sym == *"key" => {
            Some(std::mem::replace(value.as_mut(), Expr::Ident(key.clone())))
        }
        _ => None,
    })
}

struct ServerListBlockReturns<'a> {
    transform: &'a mut ServerTransform,
    key: &'a Ident,
}

impl VisitMut for ServerListBlockReturns<'_> {
    fn visit_mut_function(&mut self, _: &mut Function) {}

    fn visit_mut_arrow_expr(&mut self, _: &mut ArrowExpr) {}

    fn visit_mut_return_stmt(&mut self, statement: &mut ReturnStmt) {
        let result = statement
            .arg
            .take()
            .map(|value| *value)
            .unwrap_or(Expr::Lit(Lit::Null(Null { span: DUMMY_SP })));
        statement.arg = Some(Box::new(self.transform.row_result(result, self.key)));
    }
}

fn collect_row_pattern_reads(
    pattern: &Pat,
    read: Expr,
    reads: &mut std::collections::HashMap<Id, Expr>,
) {
    match pattern {
        Pat::Ident(binding) => {
            reads.insert(binding.id.to_id(), read);
        }
        Pat::Array(array) => {
            for (index, item) in array.elems.iter().enumerate() {
                let Some(item) = item else { continue };
                let member = Expr::Member(MemberExpr {
                    span: DUMMY_SP,
                    obj: Box::new(read.clone()),
                    prop: MemberProp::Computed(ComputedPropName {
                        span: DUMMY_SP,
                        expr: Box::new(Expr::Lit(Lit::Num(Number {
                            span: DUMMY_SP,
                            value: index as f64,
                            raw: None,
                        }))),
                    }),
                });
                collect_row_pattern_reads(item, member, reads);
            }
        }
        Pat::Object(object) => {
            for property in &object.props {
                let (key, binding) = match property {
                    ObjectPatProp::Assign(p) if p.value.is_none() => {
                        (p.key.id.sym.to_string(), Pat::Ident(p.key.clone()))
                    }
                    ObjectPatProp::KeyValue(p) => (
                        match &p.key {
                            PropName::Ident(i) => i.sym.to_string(),
                            PropName::Str(s) => s.value.to_string_lossy().to_string(),
                            _ => panic!("Rue SSR/claim list destructuring requires static keys"),
                        },
                        *p.value.clone(),
                    ),
                    _ => panic!("Rue SSR/claim list destructuring requires explicit bindings"),
                };
                let member = Expr::Member(MemberExpr {
                    span: DUMMY_SP,
                    obj: Box::new(read.clone()),
                    prop: MemberProp::Computed(ComputedPropName {
                        span: DUMMY_SP,
                        expr: Box::new(string_expr(&key)),
                    }),
                });
                collect_row_pattern_reads(&binding, member, reads);
            }
        }
        _ => panic!("Rue SSR/claim list destructuring requires explicit bindings"),
    }
}
