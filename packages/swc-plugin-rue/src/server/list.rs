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
        let fresh = |mut name: String| {
            while used.0.contains(&name) {
                name.push('_');
            }
            crate::emit::ident(&name)
        };
        for (index, pattern) in row.params.iter().enumerate() {
            let name = fresh(format!("_$rowArg{index}"));
            let getter = call_ident(name.sym.as_ref(), vec![]);
            collect_row_pattern_reads(pattern, getter, &mut reads);
            params.push(Pat::Ident(name.into()));
        }
        let key = fresh("_$rowKey".into());
        let mut prop_reads = PlanPropReads(reads);
        row_body.visit_mut_with(&mut prop_reads);
        let row_factory_body = match row_body {
            BlockStmtOrExpr::Expr(body) => {
                BlockStmtOrExpr::Expr(Box::new(self.row_result(*body, &key, None)))
            }
            BlockStmtOrExpr::BlockStmt(mut block) => {
                let mut locals = RowLocals::default();
                if self.hydrate {
                    block.visit_with(&mut locals);
                }
                let bindings = if locals.bindings.is_empty() {
                    None
                } else {
                    while params.len() < 3 {
                        params.push(Pat::Ident(fresh(format!("_$rowArg{}", params.len())).into()));
                    }
                    let slot = fresh(format!("_$rowLocals{}", self.next_node));
                    params.push(Pat::Ident(slot.clone().into()));
                    Some((slot, locals))
                };
                block.visit_mut_with(&mut ServerListBlockReturns {
                    transform: self,
                    key: &key,
                    bindings: bindings.as_ref(),
                });
                block.stmts.push(Stmt::Return(ReturnStmt {
                    span: DUMMY_SP,
                    arg: Some(Box::new(empty_row())),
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
    fn row_result(
        &mut self,
        mut result: Expr,
        key: &Ident,
        bindings: Option<&(Ident, RowLocals)>,
    ) -> Expr {
        match result {
            Expr::Paren(v) => return self.row_result(*v.expr, key, bindings),
            Expr::TsAs(v) => return self.row_result(*v.expr, key, bindings),
            Expr::TsTypeAssertion(v) => return self.row_result(*v.expr, key, bindings),
            Expr::TsNonNull(v) => return self.row_result(*v.expr, key, bindings),
            Expr::TsSatisfies(v) => return self.row_result(*v.expr, key, bindings),
            Expr::Cond(mut cond) => {
                cond.cons = Box::new(self.row_result(*cond.cons, key, bindings));
                cond.alt = Box::new(self.row_result(*cond.alt, key, bindings));
                return Expr::Cond(cond);
            }
            Expr::Bin(bin) if bin.op == BinaryOp::LogicalAnd => {
                return Expr::Cond(CondExpr {
                    span: bin.span,
                    test: bin.left,
                    cons: Box::new(self.row_result(*bin.right, key, bindings)),
                    alt: Box::new(empty_row()),
                });
            }
            Expr::Lit(Lit::Null(_) | Lit::Bool(_)) => return empty_row(),
            Expr::Ident(ref id) if id.sym == *"undefined" => return empty_row(),
            _ => {}
        }
        // A key can survive a change of return site. Keep the selected plan distinct.
        let branch = self.id();
        let value = list_row_key(&mut result, key);
        let mut plan = self.expression_plan(result);
        if let Some((slot, locals)) = bindings {
            plan = locals.capture(slot, plan);
        }
        let Some(value) = value else {
            return row_tuple(plan, branch, None);
        };
        let tuple = row_tuple(plan, branch, Some(Expr::Ident(key.clone())));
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

fn empty_row() -> Expr {
    Expr::Array(ArrayLit { span: DUMMY_SP, elems: vec![] })
}

fn row_tuple(plan: Expr, branch: Expr, key: Option<Expr>) -> Expr {
    let mut elems = vec![Some(plan.into()), Some(branch.into())];
    if let Some(key) = key {
        elems.push(Some(key.into()));
    }
    Expr::Array(ArrayLit { span: DUMMY_SP, elems })
}

fn list_row_key(expression: &mut Expr, key: &Ident) -> Option<Expr> {
    let Expr::JSXElement(element) = expression else { return None };
    element.opening.attrs.iter_mut().find_map(|attr| match attr {
        JSXAttrOrSpread::JSXAttr(JSXAttr {
            name: JSXAttrName::Ident(name),
            value: Some(JSXAttrValue::Str(value)),
            ..
        }) if name.sym == *"key" => Some(Expr::Lit(Lit::Str(value.clone()))),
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

// Only the selected return's plan survives reconciliation. Keep computations,
// branch tests and key extraction on the original lexical bindings.
#[derive(Default)]
struct RowLocals {
    bindings: std::collections::HashMap<Id, bool>,
    writable: bool,
}
impl Visit for RowLocals {
    fn visit_var_decl(&mut self, decl: &VarDecl) {
        self.writable = decl.kind != VarDeclKind::Const;
        decl.visit_children_with(self);
        self.writable = false;
    }
    fn visit_binding_ident(&mut self, binding: &BindingIdent) {
        self.bindings.insert(binding.id.to_id(), self.writable);
    }
    fn visit_fn_decl(&mut self, decl: &FnDecl) {
        self.bindings.insert(decl.ident.to_id(), false);
    }
    fn visit_expr(&mut self, _: &Expr) {}
    fn visit_class(&mut self, _: &Class) {}
}

impl RowLocals {
    fn capture(&self, slot: &Ident, mut plan: Expr) -> Expr {
        let mut reads = RowReads { locals: self, slot, values: vec![], reads: Default::default() };
        plan.visit_mut_with(&mut reads);
        if reads.values.is_empty() {
            return plan;
        }
        let values = Expr::Array(ArrayLit { span: DUMMY_SP, elems: reads.values });
        crate::emit::call_member(slot.clone(), "capture", vec![values, plan])
    }
}

struct RowReads<'a> {
    locals: &'a RowLocals,
    slot: &'a Ident,
    values: Vec<Option<ExprOrSpread>>,
    reads: std::collections::HashMap<Id, Expr>,
}
impl RowReads<'_> {
    fn read(&mut self, ident: &Ident) -> Option<Expr> {
        let id = ident.to_id();
        let writable = *self.locals.bindings.get(&id)?;
        if let Some(read) = self.reads.get(&id) {
            return Some(read.clone());
        }
        let index = Expr::Lit(Lit::Num(Number {
            span: DUMMY_SP,
            value: self.values.len() as f64,
            raw: None,
        }));
        let mut read = crate::emit::call_member(self.slot.clone(), "get", vec![index]);
        let mut value = Expr::Ident(ident.clone());
        if writable {
            // Keep assignments, increments and nested functions on the same
            // lexical binding. A copied primitive would split their state.
            let getter = Expr::Arrow(ArrowExpr {
                body: Box::new(BlockStmtOrExpr::Expr(Box::new(value))),
                ..Default::default()
            });
            let setter = Expr::Arrow(ArrowExpr {
                params: vec![Pat::Ident(self.slot.clone().into())],
                body: Box::new(BlockStmtOrExpr::Expr(Box::new(Expr::Assign(AssignExpr {
                    span: DUMMY_SP,
                    op: AssignOp::Assign,
                    left: AssignTarget::Simple(SimpleAssignTarget::Ident(ident.clone().into())),
                    right: Box::new(Expr::Ident(self.slot.clone())),
                })))),
                ..Default::default()
            });
            value = crate::emit::call_member(self.slot.clone(), "mutable", vec![getter, setter]);
            read = Expr::Member(MemberExpr {
                span: DUMMY_SP,
                obj: Box::new(read),
                prop: MemberProp::Ident(crate::emit::ident_name("value")),
            });
        }
        self.values.push(Some(value.into()));
        self.reads.insert(id, read.clone());
        Some(read)
    }
}
impl VisitMut for RowReads<'_> {
    fn visit_mut_expr(&mut self, expr: &mut Expr) {
        if let Expr::Ident(id) = expr
            && let Some(read) = self.read(id)
        {
            *expr = read;
        } else {
            expr.visit_mut_children_with(self);
        }
    }
    fn visit_mut_prop(&mut self, prop: &mut Prop) {
        if let Prop::Shorthand(id) = prop
            && let Some(read) = self.read(id)
        {
            *prop = Prop::KeyValue(KeyValueProp {
                key: PropName::Ident(id.clone().into()),
                value: Box::new(read),
            });
        } else {
            prop.visit_mut_children_with(self);
        }
    }
    fn visit_mut_simple_assign_target(&mut self, target: &mut SimpleAssignTarget) {
        if let SimpleAssignTarget::Ident(id) = target
            && let Some(Expr::Member(member)) = self.read(&id.id)
        {
            *target = SimpleAssignTarget::Member(member);
        } else {
            target.visit_mut_children_with(self);
        }
    }
}

struct ServerListBlockReturns<'a> {
    transform: &'a mut ServerTransform,
    key: &'a Ident,
    bindings: Option<&'a (Ident, RowLocals)>,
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
        statement.arg = Some(Box::new(self.transform.row_result(result, self.key, self.bindings)));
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
