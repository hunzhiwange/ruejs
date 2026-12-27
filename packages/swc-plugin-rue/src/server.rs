mod list;

use swc_core::common::{DUMMY_SP, SyntaxContext, util::take::Take};
use swc_core::ecma::ast::*;
use swc_core::ecma::visit::{Visit, VisitMut, VisitMutWith, VisitWith};

use crate::emit::{call_ident, str_lit, string_expr};

/// JSX lowering for the server renderer's compiler-only operation protocol.
pub(crate) struct ServerTransform {
    pub(crate) did_transform: bool,
    pub(crate) hydrate: bool,
    pub(crate) next_node: usize,
    pub(crate) slot_props: std::collections::HashSet<(Id, String)>,
    pub(crate) builtins: std::collections::HashMap<Id, String>,
    pub(crate) component_spans: Vec<swc_core::common::Span>,
}

impl ServerTransform {
    fn register_slot_props(&mut self, pattern: &mut Pat, setup: &mut Vec<Stmt>) -> PlanPropReads {
        let names = named_slot_props(pattern);
        let reads = plan_prop_reads(pattern, setup, &names, &mut self.slot_props);
        // Destructured and renamed props now read from the generated parameter.
        if let Pat::Ident(binding) = pattern {
            let id = binding.id.to_id();
            self.slot_props.insert((id.clone(), "children".into()));
            self.slot_props.extend(names.into_iter().map(|name| (id.clone(), name)));
        }
        reads
    }

    fn hide_slot_bindings(&mut self, pattern: &Pat) {
        // Native callers may pass an AST without SWC resolver contexts.
        struct Shadow<'a>(&'a mut ServerTransform);
        impl Visit for Shadow<'_> {
            fn visit_binding_ident(&mut self, binding: &BindingIdent) {
                let id = binding.id.to_id();
                self.0.slot_props.retain(|(source, _)| *source != id);
            }
            fn visit_expr(&mut self, _: &Expr) {}
        }
        if !self.slot_props.is_empty() {
            pattern.visit_with(&mut Shadow(self));
        }
    }

    fn is_slot_read(&self, member: &MemberExpr) -> bool {
        let name = match &member.prop {
            MemberProp::Ident(i) => i.sym.to_string(),
            MemberProp::Computed(c) => match c.expr.as_ref() {
                Expr::Lit(Lit::Str(s)) => s.value.to_string_lossy().to_string(),
                _ => return false,
            },
            _ => return false,
        };
        matches!(crate::utils::unwrap_expr(&member.obj), Expr::Ident(i) if self.slot_props.contains(&(i.to_id(), name)))
    }

    fn jsx_object_to_expr(object: &JSXObject) -> Expr {
        match object {
            JSXObject::Ident(ident) => Expr::Ident(ident.clone()),
            JSXObject::JSXMemberExpr(member) => Expr::Member(MemberExpr {
                span: DUMMY_SP,
                obj: Box::new(Self::jsx_object_to_expr(&member.obj)),
                prop: MemberProp::Ident(member.prop.clone()),
            }),
        }
    }

    fn component_name_to_expr(name: &JSXElementName) -> Expr {
        match name {
            JSXElementName::Ident(ident) => Expr::Ident(ident.clone()),
            JSXElementName::JSXMemberExpr(member) => Expr::Member(MemberExpr {
                span: DUMMY_SP,
                obj: Box::new(Self::jsx_object_to_expr(&member.obj)),
                prop: MemberProp::Ident(member.prop.clone()),
            }),
            JSXElementName::JSXNamespacedName(name) => {
                string_expr(&format!("{}:{}", name.ns.sym, name.name.sym))
            }
        }
    }

    fn native_name_to_expr(name: &JSXElementName) -> Expr {
        match name {
            JSXElementName::Ident(ident) => string_expr(ident.sym.as_ref()),
            JSXElementName::JSXNamespacedName(name) => {
                string_expr(&format!("{}:{}", name.ns.sym, name.name.sym))
            }
            JSXElementName::JSXMemberExpr(_) => Self::component_name_to_expr(name),
        }
    }

    fn attr_name(name: &JSXAttrName) -> PropName {
        match name {
            JSXAttrName::Ident(ident) => {
                let raw = ident.sym.as_ref();
                let mut chars = raw.chars();
                let safe = chars
                    .next()
                    .is_some_and(|ch| ch == '$' || ch == '_' || ch.is_ascii_alphabetic())
                    && chars.all(|ch| ch == '$' || ch == '_' || ch.is_ascii_alphanumeric());
                if safe { PropName::Ident(ident.clone()) } else { PropName::Str(str_lit(raw)) }
            }
            JSXAttrName::JSXNamespacedName(name) => {
                PropName::Str(str_lit(&format!("{}:{}", name.ns.sym, name.name.sym)))
            }
        }
    }

    fn lower_attr_value(&mut self, value: Option<JSXAttrValue>) -> Expr {
        match value {
            None => Expr::Lit(Lit::Bool(Bool { span: DUMMY_SP, value: true })),
            Some(JSXAttrValue::Str(value)) => {
                Expr::Lit(Lit::Str(Str { span: value.span, value: value.value, raw: None }))
            }
            Some(JSXAttrValue::JSXExprContainer(container)) => match container.expr {
                JSXExpr::Expr(mut expr) => {
                    expr.visit_mut_with(self);
                    *expr
                }
                JSXExpr::JSXEmptyExpr(_) => Expr::Ident(crate::emit::ident("undefined")),
            },
            Some(JSXAttrValue::JSXElement(element)) => self.lower_element(*element),
            Some(JSXAttrValue::JSXFragment(fragment)) => self.lower_fragment(fragment),
        }
    }

    fn lower_props(&mut self, attrs: Vec<JSXAttrOrSpread>) -> Expr {
        if attrs.is_empty() {
            return Expr::Lit(Lit::Null(Null { span: DUMMY_SP }));
        }

        let props = attrs
            .into_iter()
            .map(|attr| match attr {
                JSXAttrOrSpread::SpreadElement(mut spread) => {
                    spread.expr.visit_mut_with(self);
                    PropOrSpread::Spread(spread)
                }
                JSXAttrOrSpread::JSXAttr(attr) => {
                    PropOrSpread::Prop(Box::new(Prop::KeyValue(KeyValueProp {
                        key: Self::attr_name(&attr.name),
                        value: Box::new(self.lower_attr_value(attr.value)),
                    })))
                }
            })
            .collect();
        Expr::Object(ObjectLit { span: DUMMY_SP, props })
    }

    fn arrow(&self, params: Vec<Pat>, body: BlockStmtOrExpr, asynchronous: bool) -> Expr {
        Expr::Arrow(ArrowExpr {
            span: DUMMY_SP,
            ctxt: SyntaxContext::empty(),
            params,
            body: Box::new(body),
            is_async: asynchronous,
            is_generator: false,
            type_params: None,
            return_type: None,
        })
    }

    fn getter(&self, expression: Expr) -> Expr {
        self.arrow(vec![], BlockStmtOrExpr::Expr(Box::new(expression)), false)
    }

    fn instruction(&self, kind: &str, args: Vec<Expr>) -> Stmt {
        let call =
            call_ident(&format!("_${}{kind}", if self.hydrate { "claim" } else { "write" }), args);
        Stmt::Expr(ExprStmt {
            span: DUMMY_SP,
            expr: Box::new(if self.hydrate {
                call
            } else {
                Expr::Await(AwaitExpr { span: DUMMY_SP, arg: Box::new(call) })
            }),
        })
    }

    fn context() -> Expr {
        Expr::Ident(crate::emit::ident("_$ctx"))
    }
    fn id(&mut self) -> Expr {
        let id = self.next_node;
        self.next_node += 1;
        string_expr(&id.to_string())
    }
    fn plan(&mut self, children: Vec<JSXElementChild>) -> Expr {
        let stmts = self.instructions(children);
        self.arrow(
            vec![Pat::Ident(crate::emit::ident("_$ctx").into())],
            BlockStmtOrExpr::BlockStmt(BlockStmt {
                span: DUMMY_SP,
                ctxt: SyntaxContext::empty(),
                stmts,
            }),
            !self.hydrate,
        )
    }
    fn expression_plan(&mut self, expression: Expr) -> Expr {
        self.plan(vec![JSXElementChild::JSXExprContainer(JSXExprContainer {
            span: DUMMY_SP,
            expr: JSXExpr::Expr(Box::new(expression)),
        })])
    }
    fn instructions(&mut self, children: Vec<JSXElementChild>) -> Vec<Stmt> {
        let siblings = children.clone();
        let mut stmts = vec![];
        for (index, child) in children.into_iter().enumerate() {
            match child {
                JSXElementChild::JSXText(text) => {
                    let normalized = crate::text::normalize_text(text.value.as_ref());
                    if let Some(text) =
                        crate::text::compute_jsx_text_content(&siblings, index, &normalized)
                    {
                        self.expression(string_expr(&text), &mut stmts);
                    }
                }
                JSXElementChild::JSXElement(el) => self.element(*el, &mut stmts),
                JSXElementChild::JSXFragment(fragment) => {
                    stmts.extend(self.instructions(fragment.children))
                }
                JSXElementChild::JSXExprContainer(container) => {
                    if let JSXExpr::Expr(expr) = container.expr {
                        self.expression(*expr, &mut stmts);
                    }
                }
                JSXElementChild::JSXSpreadChild(_) => panic!(
                    "Rue SSR/claim requires statically compiled children; JSX spread children are unsupported"
                ),
            }
        }
        stmts
    }
    fn expression(&mut self, expression: Expr, stmts: &mut Vec<Stmt>) {
        match expression {
            Expr::Paren(p) => self.expression(*p.expr, stmts),
            Expr::TsAs(p) => self.expression(*p.expr, stmts),
            Expr::TsTypeAssertion(p) => self.expression(*p.expr, stmts),
            Expr::TsNonNull(p) => self.expression(*p.expr, stmts),
            Expr::TsSatisfies(p) => self.expression(*p.expr, stmts),
            Expr::JSXElement(el) => self.element(*el, stmts),
            Expr::JSXFragment(f) => stmts.extend(self.instructions(f.children)),
            Expr::Lit(Lit::Null(_) | Lit::Bool(_)) => {}
            Expr::Ident(ref id) if id.sym == *"undefined" => {}
            Expr::Object(_) => {
                panic!("Rue SSR/claim rejects object children; use a compiled component")
            }
            Expr::Array(array) => {
                for item in array.elems.into_iter().flatten() {
                    if item.spread.is_some() {
                        panic!("Rue SSR/claim rejects spread child arrays");
                    }
                    self.expression(*item.expr, stmts);
                }
            }
            Expr::Cond(cond) => {
                let id = self.id();
                let yes = self.expression_plan(*cond.cons);
                let no = self.expression_plan(*cond.alt);
                let choose = self.getter(Expr::Cond(CondExpr {
                    span: DUMMY_SP,
                    test: cond.test,
                    cons: Box::new(Expr::Lit(Lit::Num(Number {
                        span: DUMMY_SP,
                        value: 1.0,
                        raw: None,
                    }))),
                    alt: Box::new(Expr::Lit(Lit::Num(Number {
                        span: DUMMY_SP,
                        value: 0.0,
                        raw: None,
                    }))),
                }));
                stmts.push(self.instruction("Range", vec![Self::context(), id, choose, yes, no]));
            }
            Expr::Bin(bin) if bin.op == BinaryOp::LogicalAnd => self.expression(
                Expr::Cond(CondExpr {
                    span: DUMMY_SP,
                    test: bin.left,
                    cons: bin.right,
                    alt: Box::new(Expr::Lit(Lit::Null(Null { span: DUMMY_SP }))),
                }),
                stmts,
            ),
            Expr::Call(call) if matches!(&call.callee, Callee::Expr(c) if matches!(c.as_ref(), Expr::Member(m) if matches!(&m.prop, MemberProp::Ident(i) if i.sym == *"map"))) =>
            {
                self.list(call, stmts);
            }
            Expr::Member(ref member) if self.is_slot_read(member) => {
                let id = self.id();
                stmts.push(
                    self.instruction("Slot", vec![Self::context(), id, self.getter(expression)]),
                );
            }
            expression => {
                let id = self.id();
                stmts.push(
                    self.instruction("Text", vec![Self::context(), id, self.getter(expression)]),
                );
            }
        }
    }
    fn element(&mut self, element: JSXElement, stmts: &mut Vec<Stmt>) {
        let local_name = match &element.opening.name {
            JSXElementName::Ident(i) => i.sym.to_string(),
            _ => String::new(),
        };
        let name = self
            .builtins
            .get(&match &element.opening.name {
                JSXElementName::Ident(i) => i.to_id(),
                _ => ("".into(), SyntaxContext::empty()),
            })
            .cloned()
            .unwrap_or(local_name.clone());
        if (name == "Fragment" || name == "Template")
            && matches!(&element.opening.name, JSXElementName::Ident(i) if self.builtins.contains_key(&i.to_id()))
        {
            if name == "Fragment"
                && let Some(attr) = element.opening.attrs.into_iter().rev().find_map(|attr| match attr {
                    JSXAttrOrSpread::JSXAttr(attr) if matches!(&attr.name, JSXAttrName::Ident(i) if i.sym == *"ref") => Some(attr),
                    _ => None,
                })
            {
                let mut args = vec![Self::context(), self.id(), self.plan(element.children)];
                if self.hydrate {
                    let value = self.lower_attr_value(attr.value);
                    args.push(self.getter(value));
                }
                stmts.push(self.instruction("Fragment", args));
                return;
            }
            stmts.extend(self.instructions(element.children));
            return;
        }
        let id = self.id();
        let component = crate::utils::is_component(&element.opening.name);
        let builtin = self.builtins.contains_key(&match &element.opening.name {
            JSXElementName::Ident(i) => i.to_id(),
            _ => ("".into(), SyntaxContext::empty()),
        }) && ["Teleport", "Transition", "TransitionGroup", "KeepAlive", "Suspense"]
            .contains(&name.as_str());
        let props = self.lower_props(element.opening.attrs);
        if !component && ["textarea", "title", "script", "style"].contains(&name.as_str()) {
            let mut values = vec![];
            for child in element.children {
                let value = match child {
                    JSXElementChild::JSXText(text) => string_expr(text.value.as_ref()),
                    JSXElementChild::JSXExprContainer(JSXExprContainer {
                        expr: JSXExpr::Expr(expr),
                        ..
                    }) => *expr,
                    JSXElementChild::JSXExprContainer(_) => continue,
                    _ => panic!("Rue raw text elements require scalar children"),
                };
                values.push(Some(ExprOrSpread { spread: None, expr: Box::new(value) }));
            }
            let raw_id = self.id();
            let raw = self.instruction(
                "RawText",
                vec![
                    Self::context(),
                    raw_id,
                    self.getter(Expr::Array(ArrayLit { span: DUMMY_SP, elems: values })),
                ],
            );
            let children = self.arrow(
                vec![Pat::Ident(crate::emit::ident("_$ctx").into())],
                BlockStmtOrExpr::BlockStmt(BlockStmt {
                    span: DUMMY_SP,
                    ctxt: SyntaxContext::empty(),
                    stmts: vec![raw],
                }),
                !self.hydrate,
            );
            stmts.push(self.instruction(
                "Element",
                vec![Self::context(), id, string_expr(&name), self.getter(props), children],
            ));
            return;
        }
        let meaningful: Vec<_> = element
            .children
            .iter()
            .filter(
                |child| !matches!(child, JSXElementChild::JSXText(t) if t.value.trim().is_empty()),
            )
            .cloned()
            .collect();
        let mut selection = None;
        if builtin && ["Transition", "KeepAlive"].contains(&name.as_str()) && meaningful.len() == 1
        {
            if let JSXElementChild::JSXExprContainer(JSXExprContainer {
                expr: JSXExpr::Expr(expr),
                ..
            }) = &meaningful[0]
            {
                match expr.as_ref() {
                    Expr::Cond(cond) => {
                        selection =
                            Some(((*cond.test).clone(), (*cond.cons).clone(), (*cond.alt).clone()))
                    }
                    Expr::Bin(bin) if bin.op == BinaryOp::LogicalAnd => {
                        selection = Some((
                            (*bin.left).clone(),
                            (*bin.right).clone(),
                            Expr::Lit(Lit::Null(Null { span: DUMMY_SP })),
                        ))
                    }
                    _ => {}
                }
            }
        }
        let (children, extra) = if let Some((test, yes, no)) = selection {
            let yes = self.expression_plan(yes);
            let no = self.expression_plan(no);
            (yes, vec![self.getter(test), no])
        } else {
            (
                if component && !builtin && meaningful.is_empty() {
                    Expr::Lit(Lit::Null(Null { span: DUMMY_SP }))
                } else {
                    self.plan(element.children)
                },
                vec![],
            )
        };
        let type_expr = if component {
            Self::component_name_to_expr(&element.opening.name)
        } else {
            Self::native_name_to_expr(&element.opening.name)
        };
        stmts.push(self.instruction(
            if builtin {
                &name
            } else if component {
                "Component"
            } else {
                "Element"
            },
            if builtin {
                let mut args = vec![Self::context(), id, self.getter(props), children];
                args.extend(extra);
                args
            } else {
                vec![Self::context(), id, type_expr, self.getter(props), children]
            },
        ));
    }
    fn lower_element(&mut self, element: JSXElement) -> Expr {
        self.did_transform = true;
        self.plan(vec![JSXElementChild::JSXElement(Box::new(element))])
    }
    fn lower_fragment(&mut self, fragment: JSXFragment) -> Expr {
        self.did_transform = true;
        self.plan(fragment.children)
    }
}

fn root_jsx(expression: &Expr) -> bool {
    match expression {
        Expr::JSXElement(_) | Expr::JSXFragment(_) => true,
        Expr::Paren(p) => root_jsx(&p.expr),
        Expr::Cond(c) => root_jsx(&c.cons) || root_jsx(&c.alt),
        Expr::Bin(b) if b.op == BinaryOp::LogicalAnd => root_jsx(&b.right),
        Expr::Array(a) => a.elems.iter().flatten().any(|e| root_jsx(&e.expr)),
        _ => false,
    }
}

struct PlanPropReads(std::collections::HashMap<Id, Expr>);
impl VisitMut for PlanPropReads {
    fn visit_mut_expr(&mut self, expr: &mut Expr) {
        if let Expr::Ident(id) = expr
            && let Some(value) = self.0.get(&id.to_id())
        {
            *expr = value.clone();
        } else {
            expr.visit_mut_children_with(self);
        }
    }
    fn visit_mut_prop(&mut self, prop: &mut Prop) {
        if let Prop::Shorthand(id) = prop
            && let Some(value) = self.0.get(&id.to_id())
        {
            *prop = Prop::KeyValue(KeyValueProp {
                key: PropName::Ident(id.clone().into()),
                value: Box::new(value.clone()),
            });
        } else {
            prop.visit_mut_children_with(self);
        }
    }
}
// Bind once before setup. A non-tracking peek preserves parameter order without
// subscribing the parent render to every input of this component.
fn bind_plan_value(setup: &mut Vec<Stmt>, binding: &Ident, value: Expr) -> Ident {
    let slot = Ident::new(format!("_$plan_{}", binding.sym).into(), DUMMY_SP, binding.ctxt);
    let getter = Expr::Arrow(ArrowExpr {
        body: Box::new(BlockStmtOrExpr::Expr(Box::new(value))),
        ..Default::default()
    });
    setup.push(crate::emit::const_decl(slot.clone(), call_ident("computed", vec![getter])));
    setup.push(Stmt::Expr(ExprStmt {
        span: DUMMY_SP,
        expr: Box::new(crate::emit::call_member(slot.clone(), "peek", vec![])),
    }));
    slot
}

fn plan_prop_reads(
    pattern: &mut Pat,
    setup: &mut Vec<Stmt>,
    named_slots: &[String],
    slots: &mut std::collections::HashSet<(Id, String)>,
) -> PlanPropReads {
    let mut reads = PlanPropReads(std::collections::HashMap::new());
    if let Pat::Object(object) = pattern {
        let props = crate::emit::ident("_$planProps");
        let excluded: Vec<String> = object
            .props
            .iter()
            .filter_map(|property| match property {
                ObjectPatProp::Assign(p) => Some(p.key.id.sym.to_string()),
                ObjectPatProp::KeyValue(p) => Some(match &p.key {
                    PropName::Ident(i) => i.sym.to_string(),
                    PropName::Str(s) => s.value.to_string_lossy().to_string(),
                    _ => panic!("Rue SSR/claim destructured props require static keys"),
                }),
                ObjectPatProp::Rest(_) => None,
            })
            .collect();
        for property in &object.props {
            if let ObjectPatProp::Rest(rest) = property {
                let Pat::Ident(binding) = rest.arg.as_ref() else {
                    panic!("Rue SSR/claim requires an identifier for rest props");
                };
                let omitted =
                    crate::compiled_component::omitted_props_expr(props.clone(), &excluded);
                let slot = bind_plan_value(setup, &binding.id, omitted);
                reads
                    .0
                    .insert(binding.id.to_id(), Expr::Member(crate::emit::member(slot, "value")));
                continue;
            }
            let (binding, key, default) = match property {
                ObjectPatProp::Assign(p) => {
                    (p.key.id.clone(), p.key.id.sym.to_string(), p.value.clone())
                }
                ObjectPatProp::KeyValue(p) => {
                    let key = match &p.key {
                        PropName::Ident(i) => i.sym.to_string(),
                        PropName::Str(s) => s.value.to_string_lossy().to_string(),
                        _ => panic!("Rue SSR/claim destructured props require static keys"),
                    };
                    match p.value.as_ref() {
                        Pat::Ident(i) => (i.id.clone(), key, None),
                        Pat::Assign(a) => match a.left.as_ref() {
                            Pat::Ident(i) => (i.id.clone(), key, Some(a.right.clone())),
                            _ => panic!("Rue SSR/claim requires shallow destructured props"),
                        },
                        _ => panic!("Rue SSR/claim requires shallow destructured props"),
                    }
                }
                ObjectPatProp::Rest(_) => unreachable!(),
            };
            let read = Expr::Member(MemberExpr {
                span: DUMMY_SP,
                obj: Box::new(Expr::Ident(props.clone())),
                prop: MemberProp::Computed(ComputedPropName {
                    span: DUMMY_SP,
                    expr: Box::new(string_expr(&key)),
                }),
            });
            let value = if let Some(mut default) = default {
                default.visit_mut_with(&mut reads);
                let slot =
                    bind_plan_value(setup, &binding, crate::pre::with_default_expr(read, *default));
                if key == "children" || named_slots.contains(&key) {
                    slots.insert((slot.to_id(), "value".into()));
                }
                Expr::Member(crate::emit::member(slot, "value"))
            } else {
                read
            };
            reads.0.insert(binding.to_id(), value);
        }
        *pattern = Pat::Ident(BindingIdent { id: props, type_ann: object.type_ann.clone() });
    }
    reads
}

struct EmptyPlanReturns(Expr);
impl VisitMut for EmptyPlanReturns {
    fn visit_mut_function(&mut self, _: &mut Function) {}
    fn visit_mut_arrow_expr(&mut self, _: &mut ArrowExpr) {}
    fn visit_mut_return_stmt(&mut self, statement: &mut ReturnStmt) {
        if statement.arg.as_ref().is_none_or(|value| {
            matches!(
                value.as_ref(),
                Expr::Lit(Lit::Null(_)) | Expr::Lit(Lit::Bool(Bool { value: false, .. }))
            )
        }) {
            statement.arg = Some(Box::new(self.0.clone()));
        }
    }
}

fn named_slot_props(pattern: &Pat) -> Vec<String> {
    let annotation = match pattern {
        Pat::Object(p) => p.type_ann.as_ref(),
        Pat::Ident(p) => p.type_ann.as_ref(),
        _ => None,
    };
    let Some(annotation) = annotation else { return vec![] };
    let TsType::TsTypeLit(literal) = annotation.type_ann.as_ref() else { return vec![] };
    struct SlotType(bool);
    impl Visit for SlotType {
        fn visit_ident(&mut self, ident: &Ident) {
            self.0 |= matches!(ident.sym.as_ref(), "RenderableOutput" | "ServerPlan" | "ClaimPlan");
        }
    }
    literal
        .members
        .iter()
        .filter_map(|member| {
            let TsTypeElement::TsPropertySignature(property) = member else { return None };
            let mut slot = SlotType(false);
            property.type_ann.as_ref()?.visit_with(&mut slot);
            if !slot.0 {
                return None;
            }
            match property.key.as_ref() {
                Expr::Ident(i) => Some(i.sym.to_string()),
                Expr::Lit(Lit::Str(s)) => Some(s.value.to_string_lossy().to_string()),
                _ => None,
            }
        })
        .collect()
}

impl VisitMut for ServerTransform {
    fn visit_mut_block_stmt(&mut self, block: &mut BlockStmt) {
        let previous_slots = self.slot_props.clone();
        for stmt in &block.stmts {
            if let Stmt::Decl(Decl::Var(decl)) = stmt {
                for var in &decl.decls {
                    self.hide_slot_bindings(&var.name);
                }
            }
        }
        block.visit_mut_children_with(self);
        self.slot_props = previous_slots;
    }

    fn visit_mut_arrow_expr(&mut self, arrow: &mut ArrowExpr) {
        let component = self.component_spans.contains(&arrow.span)
            || match arrow.body.as_ref() {
                BlockStmtOrExpr::Expr(expr) => root_jsx(expr),
                BlockStmtOrExpr::BlockStmt(block) => {
                    crate::pre::has_component_render_return_in_block(block)
                }
            };
        let previous_slots = self.slot_props.clone();
        for param in &arrow.params {
            self.hide_slot_bindings(param);
        }
        let mut setup = Vec::new();
        let mut prop_reads = PlanPropReads(std::collections::HashMap::new());
        if component {
            if let Some(pattern) = arrow.params.first_mut() {
                prop_reads = self.register_slot_props(pattern, &mut setup);
                arrow.body.visit_mut_with(&mut prop_reads);
            }
            if let BlockStmtOrExpr::BlockStmt(body) = arrow.body.as_mut() {
                body.visit_mut_with(&mut EmptyPlanReturns(self.plan(vec![])));
            }
        }
        setup.visit_mut_with(self);
        arrow.visit_mut_children_with(self);
        arrow.body.visit_mut_with(&mut prop_reads);
        // Insert after lowering so generated declarations do not shadow slot sources.
        if !setup.is_empty() {
            match arrow.body.as_mut() {
                BlockStmtOrExpr::BlockStmt(block) => {
                    block.stmts.splice(..0, setup);
                }
                BlockStmtOrExpr::Expr(expr) => {
                    setup.push(Stmt::Return(ReturnStmt { span: DUMMY_SP, arg: Some(expr.take()) }));
                    *arrow.body = BlockStmtOrExpr::BlockStmt(BlockStmt {
                        stmts: setup,
                        ..Default::default()
                    });
                }
            }
        }
        self.slot_props = previous_slots;
    }
    fn visit_mut_function(&mut self, function: &mut Function) {
        let previous_slots = self.slot_props.clone();
        for param in function.params.iter().map(|p| &p.pat) {
            self.hide_slot_bindings(param);
        }
        let mut setup = Vec::new();
        let mut prop_reads = PlanPropReads(std::collections::HashMap::new());
        if let Some(body) = &mut function.body
            && (self.component_spans.contains(&function.span)
                || crate::pre::has_component_render_return_in_block(body))
        {
            if let Some(parameter) = function.params.first_mut() {
                prop_reads = self.register_slot_props(&mut parameter.pat, &mut setup);
                body.visit_mut_with(&mut prop_reads);
            }
            body.visit_mut_with(&mut EmptyPlanReturns(self.plan(vec![])));
        }
        setup.visit_mut_with(self);
        function.visit_mut_children_with(self);
        function.body.visit_mut_with(&mut prop_reads);
        if let Some(body) = &mut function.body {
            body.stmts.splice(..0, setup);
        }
        self.slot_props = previous_slots;
    }
    fn visit_mut_expr(&mut self, expression: &mut Expr) {
        if root_jsx(expression) && !matches!(expression, Expr::JSXElement(_) | Expr::JSXFragment(_))
        {
            self.did_transform = true;
            *expression = self.expression_plan(expression.clone());
            return;
        }
        let lowered = match expression {
            Expr::JSXElement(element) => Some(self.lower_element((**element).clone())),
            Expr::JSXFragment(fragment) => Some(self.lower_fragment(fragment.clone())),
            _ => None,
        };
        if let Some(lowered) = lowered {
            *expression = lowered;
        } else {
            expression.visit_mut_children_with(self);
        }
    }
}

pub(crate) fn builtin_bindings(program: &Program) -> std::collections::HashMap<Id, String> {
    let mut result = std::collections::HashMap::new();
    if let Program::Module(module) = program {
        for item in &module.body {
            if let ModuleItem::ModuleDecl(ModuleDecl::Import(import)) = item {
                if !matches!(import.src.value.as_str(), Some("@rue-js/rue" | "@rue-js/runtime")) {
                    continue;
                }
                for spec in &import.specifiers {
                    if let ImportSpecifier::Named(spec) = spec {
                        let imported = match &spec.imported {
                            Some(ModuleExportName::Ident(i)) => i.sym.to_string(),
                            _ => spec.local.sym.to_string(),
                        };
                        if [
                            "Teleport",
                            "Transition",
                            "TransitionGroup",
                            "KeepAlive",
                            "Suspense",
                            "Template",
                            "Fragment",
                        ]
                        .contains(&imported.as_str())
                        {
                            result.insert(spec.local.to_id(), imported);
                        }
                    }
                }
            }
        }
    }
    result
}

pub(crate) fn route_context_imports(module: &mut Module, hydrate: bool) {
    if !hydrate {
        struct IgnoreEffect;
        impl VisitMut for IgnoreEffect {
            fn visit_mut_expr(&mut self, expr: &mut Expr) {
                if let Expr::Ident(id) = expr
                    && id.sym == *"_$compiledUseEffect"
                {
                    id.sym = "_$writeIgnoreLifecycle".into();
                } else {
                    expr.visit_mut_children_with(self);
                }
            }
        }
        module.visit_mut_with(&mut IgnoreEffect);
    }

    for item in &mut module.body {
        if let ModuleItem::ModuleDecl(ModuleDecl::Import(import)) = item {
            if !matches!(import.src.value.as_str(), Some("@rue-js/rue" | "@rue-js/runtime")) {
                continue;
            }
            for spec in &mut import.specifiers {
                if let ImportSpecifier::Named(spec) = spec {
                    let name = match &spec.imported {
                        Some(ModuleExportName::Ident(i)) => i.sym.as_ref(),
                        _ => spec.local.sym.as_ref(),
                    };
                    let helper = match name {
                        "onServerPrefetch" => {
                            if hydrate {
                                "_$claimIgnoreLifecycle"
                            } else {
                                "_$writePrefetch"
                            }
                        }
                        "onBeforeMount" | "onMounted" | "onBeforeUpdate" | "onUpdated"
                        | "onBeforeUnmount" | "onUnmounted" | "onActivated" | "onDeactivated"
                        | "useEffect"
                            if !hydrate =>
                        {
                            "_$writeIgnoreLifecycle"
                        }
                        "createContext" => "_$planContext",
                        "useContext" => "_$planUseContext",
                        "useComponent" => "_$planAsyncComponent",
                        _ => continue,
                    };
                    spec.imported = Some(ModuleExportName::Ident(crate::emit::ident(helper)));
                }
            }
        }
    }
}
