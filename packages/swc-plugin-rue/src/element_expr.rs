// SWC 常量与上下文：DUMMY_SP（稳定 span）、SyntaxContext（统一 empty）
use std::collections::HashSet;

use swc_core::common::util::take::Take;
use swc_core::common::{DUMMY_SP, SyntaxContext};
// SWC ECMAScript AST 节点类型集合（JSXExprContainer/CondExpr/BinExpr/ArrowExpr 等）
use swc_core::ecma::ast::*;
use swc_core::ecma::visit::{Visit, VisitMut, VisitMutWith, VisitWith};

use crate::emit::*;
use crate::log;
use crate::utils::is_static_empty_like;
use crate::vapor::VaporTransform;

pub(crate) fn is_global_scalar_constructor_name(name: &str) -> bool {
    matches!(name, "String" | "Number" | "Boolean")
}

fn make_vapor_expr_from_child_body(child_body: Vec<Stmt>, compiled_anchor: bool) -> Expr {
    let arrow = Expr::Arrow(ArrowExpr {
        span: DUMMY_SP,
        params: vec![],
        body: Box::new(BlockStmtOrExpr::BlockStmt(BlockStmt {
            span: DUMMY_SP,
            ctxt: SyntaxContext::empty(),
            stmts: child_body,
        })),
        is_async: false,
        is_generator: false,
        type_params: None,
        return_type: None,
        ctxt: SyntaxContext::empty(),
    });
    let mut args = vec![arrow];
    if compiled_anchor {
        args.push(Expr::Lit(Lit::Bool(Bool { span: DUMMY_SP, value: true })));
    }
    call_ident("_$compiledRoot", args)
}

struct ReactiveKeyDetector {
    found: bool,
}

impl Visit for ReactiveKeyDetector {
    fn visit_member_expr(&mut self, member: &MemberExpr) {
        if let MemberProp::Ident(prop) = &member.prop
            && prop.sym.as_ref() == "value"
        {
            self.found = true;
            return;
        }
        member.visit_children_with(self);
    }

    fn visit_call_expr(&mut self, call: &CallExpr) {
        if call.args.is_empty()
            && let Callee::Expr(callee) = &call.callee
            && let Expr::Member(member) = crate::utils::unwrap_expr(callee.as_ref())
            && let MemberProp::Ident(prop) = &member.prop
            && prop.sym.as_ref() == "get"
        {
            self.found = true;
            return;
        }
        call.visit_children_with(self);
    }
}

pub(crate) fn extract_reactive_jsx_key_expr(jsx_el: &JSXElement) -> Option<Expr> {
    jsx_el.opening.attrs.iter().find_map(|attr| {
        let JSXAttrOrSpread::JSXAttr(attr) = attr else {
            return None;
        };
        let JSXAttrName::Ident(name) = &attr.name else {
            return None;
        };
        if name.sym.as_ref() != "key" {
            return None;
        }
        let Some(JSXAttrValue::JSXExprContainer(container)) = &attr.value else {
            return None;
        };
        let JSXExpr::Expr(expr) = &container.expr else {
            return None;
        };
        let mut detector = ReactiveKeyDetector { found: false };
        expr.visit_with(&mut detector);
        detector.found.then(|| crate::utils::unwrap_expr(expr.as_ref()).clone())
    })
}

fn jsx_element_to_slot_expr(vt: &mut VaporTransform, jsx_el: &JSXElement) -> Expr {
    if let Some(builtin) = crate::element_builtin::build(vt, jsx_el) {
        return builtin;
    }
    if crate::utils::is_component(&jsx_el.opening.name) {
        if let Some(dynamic) =
            crate::element_component::build_compiled_dynamic_component_expr(vt, jsx_el)
        {
            return dynamic;
        }
        if crate::element_component::is_compiled_component_element(vt, jsx_el)
            && let Some(read_props) =
                crate::element_component::build_compiled_component_read_props(vt, jsx_el)
        {
            let component = crate::element_component::jsx_name_to_expr(&jsx_el.opening.name)
                .expect("compiled component names exclude namespaces");
            return call_ident("_$compiledComponent", vec![component, read_props]);
        }
        let mut component = jsx_el.clone();
        let rewrite =
            crate::element_component::rewrite_component_children_to_props(vt, &mut component);
        let mount_expr = rewrite
            .direct_render_expr
            .unwrap_or_else(|| crate::element_component::build_component_mount_expr(&component));
        return crate::element_component::component_expr_with_prelude(rewrite.stmts, mount_expr);
    }
    if !vt.current_function_is_async()
        && crate::element_children::is_compiled_safe_element(vt, jsx_el)
    {
        let block = crate::element_children::compiled_scalar_element_to_block(vt, jsx_el);
        let compiled_expr = crate::element_children::compiled_block_to_root_expr(block);
        return match extract_reactive_jsx_key_expr(jsx_el) {
            Some(key_expr) => call_ident("_$compiledWithKey", vec![compiled_expr, key_expr]),
            None => compiled_expr,
        };
    }
    if vt.static_templates
        && !vt.current_function_is_async()
        && let Some((handle, reserved_elements)) =
            crate::vapor::template::static_root_handle_expr(jsx_el)
    {
        vt.next_el += reserved_elements;
        return match extract_reactive_jsx_key_expr(jsx_el) {
            Some(key_expr) => call_ident("_$compiledWithKey", vec![handle, key_expr]),
            None => handle,
        };
    }
    let child_root = ident("_root");
    let mut child_body: Vec<Stmt> =
        vec![const_decl(child_root.clone(), call_ident("_$createDocumentFragment", vec![]))];
    crate::elements::build_element(vt, jsx_el, &child_root, &mut child_body);
    if vt.is_once_context() {
        crate::vapor::flatten_once_watch_effects(&mut child_body);
    }
    child_body.push(return_root(child_root.clone()));
    // Component setup can synchronously restore state from onErrorCaptured. Keep its
    // historical deferred replacement boundary so that recovery schedules after the
    // failing render; native compiled branches can replace their stable anchor in place.
    let vapor_expr = make_vapor_expr_from_child_body(
        child_body,
        !crate::utils::is_component(&jsx_el.opening.name),
    );
    match extract_reactive_jsx_key_expr(jsx_el) {
        Some(key_expr) => call_ident("_$compiledWithKey", vec![vapor_expr, key_expr]),
        None => vapor_expr,
    }
}

fn jsx_fragment_to_slot_expr(vt: &mut VaporTransform, frag: &JSXFragment) -> Expr {
    if !vt.current_function_is_async()
        && crate::element_children::is_compiled_safe_fragment(vt, frag)
    {
        let block = crate::element_children::compiled_fragment_to_block(vt, frag);
        return crate::element_children::compiled_block_to_root_expr(block);
    }
    let child_root = ident("_root");
    let mut child_body: Vec<Stmt> =
        vec![const_decl(child_root.clone(), call_ident("_$createDocumentFragment", vec![]))];
    crate::element_fragment::emit_fragment_children(
        vt,
        &child_root,
        &frag.children,
        &mut child_body,
    );
    if vt.is_once_context() {
        crate::vapor::flatten_once_watch_effects(&mut child_body);
    }
    child_body.push(return_root(child_root.clone()));
    make_vapor_expr_from_child_body(child_body, true)
}

pub(crate) fn jsx_expr_to_slot_expr(vt: &mut VaporTransform, inner: &Expr) -> Option<Expr> {
    match inner {
        Expr::JSXElement(jsx_el) => Some(jsx_element_to_slot_expr(vt, jsx_el)),
        Expr::JSXFragment(frag) => Some(jsx_fragment_to_slot_expr(vt, frag)),
        Expr::Array(array) => {
            literal_array_fragment(array).map(|fragment| jsx_fragment_to_slot_expr(vt, &fragment))
        }
        _ => None,
    }
}

pub(crate) fn is_compiled_slot_source_expr(expr: &Expr) -> bool {
    let inner = crate::utils::unwrap_expr(expr);
    matches!(inner, Expr::Member(MemberExpr { obj, .. }) if matches!(crate::utils::unwrap_expr(obj), Expr::Ident(id) if id.sym == "slots"))
        || matches!(
            inner,
            Expr::Member(MemberExpr { prop: MemberProp::Ident(prop), .. })
                if prop.sym.as_ref() == "children"
        )
        || matches!(
            inner,
            Expr::Call(CallExpr { callee: Callee::Expr(callee), args, .. })
                if args.is_empty()
                    && matches!(
                        crate::utils::unwrap_expr(callee.as_ref()),
                        Expr::Member(MemberExpr { obj, prop: MemberProp::Ident(prop), .. })
                            if prop.sym.as_ref() == "get"
                                && matches!(crate::utils::unwrap_expr(obj.as_ref()), Expr::Ident(id) if id.sym.as_ref().starts_with("_$rueCompiledSlot"))
                    )
        )
}

pub(crate) fn is_compiled_slot_expr(vt: &VaporTransform, expr: &Expr) -> bool {
    is_compiled_slot_source_expr(expr)
        || matches!(crate::utils::unwrap_expr(expr), Expr::Call(CallExpr {callee: Callee::Expr(callee), ..})
            if matches!(callee.as_ref(), Expr::Ident(id) if id.sym == *"_$compiledValueFactory"))
        || matches!(crate::utils::unwrap_expr(expr),
        Expr::Member(MemberExpr {obj, ..})
            if matches!(crate::utils::unwrap_expr(obj), Expr::Ident(id)
                if vt.reactive_kind(id.sym.as_ref()) == Some(crate::reactive_provenance::ReactiveKind::SlotsValue)))
}

/// Build the compiled slot ABI. A mounted call returns `CompiledBlock`; a value-style
/// call without a target returns the compact root so ordinary children helpers remain compatible.
pub(crate) fn compiled_slot_factory_expr(vt: &mut VaporTransform, inner: &Expr) -> Option<Expr> {
    let compiled = compiled_branch_result(vt, inner).or_else(|| {
        // JSX-valued named props may contain opaque runtime values. They are not a
        // compiler-proven closed branch, but the normal Vapor child lowering can
        // still preserve them through the value-factory boundary. Dropping the
        // whole prop here turns a valid preview/panel into a silent blank.
        jsx_expr_to_slot_expr(vt, crate::utils::unwrap_expr(inner))
    })?;
    let create_ident = vt.next_slot_ident();
    let create = Expr::Arrow(ArrowExpr {
        span: DUMMY_SP,
        params: vec![],
        body: Box::new(BlockStmtOrExpr::Expr(Box::new(compiled))),
        is_async: false,
        is_generator: false,
        type_params: None,
        return_type: None,
        ctxt: SyntaxContext::empty(),
    });
    let mount = call_ident(
        "_$mountCompiledSlotFactory",
        vec![
            Expr::Ident(ident("target")),
            Expr::Ident(ident("owner")),
            Expr::Ident(create_ident.clone()),
        ],
    );
    let factory = Expr::Arrow(ArrowExpr {
        span: DUMMY_SP,
        params: vec![
            Pat::Ident(BindingIdent { id: ident("target"), type_ann: None }),
            Pat::Ident(BindingIdent { id: ident("slotProps"), type_ann: None }),
            Pat::Ident(BindingIdent { id: ident("owner"), type_ann: None }),
        ],
        body: Box::new(BlockStmtOrExpr::BlockStmt(BlockStmt {
            span: DUMMY_SP,
            ctxt: SyntaxContext::empty(),
            stmts: vec![
                const_decl(create_ident.clone(), create),
                Stmt::Return(ReturnStmt {
                    span: DUMMY_SP,
                    arg: Some(Box::new(Expr::Cond(CondExpr {
                        span: DUMMY_SP,
                        test: Box::new(Expr::Bin(BinExpr {
                            span: DUMMY_SP,
                            op: BinaryOp::EqEq,
                            left: Box::new(Expr::Ident(ident("target"))),
                            right: Box::new(Expr::Lit(Lit::Null(Null { span: DUMMY_SP }))),
                        })),
                        cons: Box::new(call_ident(create_ident.sym.as_ref(), vec![])),
                        alt: Box::new(mount),
                    }))),
                }),
            ],
        })),
        is_async: false,
        is_generator: false,
        type_params: None,
        return_type: None,
        ctxt: SyntaxContext::empty(),
    });
    (crate::compiled_invariants::compiled_slot_factory_proof(&factory)
        == crate::compiled_invariants::CompiledSlotMountProof::Mountable)
        .then_some(factory)
}

fn compiled_root_from_stmts(stmts: Vec<Stmt>) -> Expr {
    crate::element_children::compiled_block_to_root_expr(BlockStmt {
        span: DUMMY_SP,
        ctxt: SyntaxContext::empty(),
        stmts,
    })
}

fn empty_compiled_root_expr() -> Expr {
    let root = ident("_root");
    compiled_root_from_stmts(vec![
        const_decl(root.clone(), call_ident("_$createDocumentFragment", vec![])),
        return_root(root),
    ])
}

fn typeof_is(value: Expr, expected: &str) -> Expr {
    Expr::Bin(BinExpr {
        span: DUMMY_SP,
        op: BinaryOp::EqEqEq,
        left: Box::new(Expr::Unary(UnaryExpr {
            span: DUMMY_SP,
            op: UnaryOp::TypeOf,
            arg: Box::new(value),
        })),
        right: Box::new(string_expr(expected)),
    })
}

fn scalar_text_value(value: Expr) -> Expr {
    let is_string_or_number = Expr::Bin(BinExpr {
        span: DUMMY_SP,
        op: BinaryOp::LogicalOr,
        left: Box::new(typeof_is(value.clone(), "string")),
        right: Box::new(typeof_is(value.clone(), "number")),
    });
    let is_text = Expr::Bin(BinExpr {
        span: DUMMY_SP,
        op: BinaryOp::LogicalOr,
        left: Box::new(is_string_or_number),
        right: Box::new(typeof_is(value.clone(), "bigint")),
    });
    Expr::Cond(CondExpr {
        span: DUMMY_SP,
        test: Box::new(is_text),
        cons: Box::new(value),
        alt: Box::new(string_expr("")),
    })
}

fn scalar_compiled_root_expr(value: Expr) -> Expr {
    let root = ident("_root");
    compiled_root_from_stmts(vec![
        const_decl(
            root.clone(),
            call_ident("_$compiledCreateTextNode", vec![scalar_text_value(value)]),
        ),
        return_root(root),
    ])
}

fn renderable_value_compiled_root_expr(vt: &mut VaporTransform, value: Expr) -> Expr {
    let root = ident("_root");
    let anchor = ident("__rue_slot_anchor");
    let mut stmts = vec![
        const_decl(root.clone(), call_ident("_$createDocumentFragment", vec![])),
        const_decl(
            anchor.clone(),
            call_ident("_$compiledCreateComment", vec![string_expr("rue:slot")]),
        ),
        crate::emit::append_child(root.clone(), Expr::Ident(anchor.clone())),
    ];
    crate::element_slot::render_between_for_slot_at(vt, &root, &anchor, &value, &mut stmts);
    stmts.push(return_root(root));
    compiled_root_from_stmts(stmts)
}

fn return_expr(expr: Expr) -> Stmt {
    Stmt::Return(ReturnStmt { span: DUMMY_SP, arg: Some(Box::new(expr)) })
}

fn compiled_branch_factory(stmts: Vec<Stmt>) -> Expr {
    call_ident(
        "_$compiledBranch",
        vec![Expr::Arrow(ArrowExpr {
            span: DUMMY_SP,
            params: vec![],
            body: Box::new(BlockStmtOrExpr::BlockStmt(BlockStmt {
                span: DUMMY_SP,
                ctxt: SyntaxContext::empty(),
                stmts,
            })),
            is_async: false,
            is_generator: false,
            type_params: None,
            return_type: None,
            ctxt: SyntaxContext::empty(),
        })],
    )
}

fn compiled_branch_case_with_refresh(key: Expr, result: Expr, refresh: bool) -> Expr {
    let mut props = vec![
        PropOrSpread::Prop(Box::new(Prop::KeyValue(KeyValueProp {
            key: PropName::Ident(ident_name("__rue_compiled_branch_key")),
            value: Box::new(key),
        }))),
        PropOrSpread::Prop(Box::new(Prop::KeyValue(KeyValueProp {
            key: PropName::Ident(ident_name("create")),
            value: Box::new(Expr::Arrow(ArrowExpr {
                span: DUMMY_SP,
                params: vec![],
                body: Box::new(BlockStmtOrExpr::Expr(Box::new(result))),
                is_async: false,
                is_generator: false,
                type_params: None,
                return_type: None,
                ctxt: SyntaxContext::empty(),
            })),
        }))),
    ];
    if refresh {
        props.insert(
            1,
            PropOrSpread::Prop(Box::new(Prop::KeyValue(KeyValueProp {
                key: PropName::Ident(ident_name("__rue_compiled_branch_refresh")),
                value: Box::new(Expr::Lit(Lit::Bool(Bool { span: DUMMY_SP, value: true }))),
            }))),
        );
    }
    Expr::Object(ObjectLit { span: DUMMY_SP, props })
}

pub(crate) fn compiled_branch_case(key: Expr, result: Expr) -> Expr {
    compiled_branch_case_with_refresh(key, result, false)
}

pub(crate) fn refreshing_compiled_branch_case(key: Expr, result: Expr) -> Expr {
    compiled_branch_case_with_refresh(key, result, true)
}

// Mixed component returns bypass the closed-component pass. Give the
// remaining conditional the same reactive boundary as a JSX child, while
// leaving ordinary helper functions and already lowered roots alone.
pub(crate) fn normalize_component_return(expr: &mut Box<Expr>) {
    let inner = crate::utils::unwrap_expr(expr);
    if !matches!(
        inner,
        Expr::Cond(_)
            | Expr::Bin(BinExpr {
                op: BinaryOp::LogicalAnd | BinaryOp::LogicalOr | BinaryOp::NullishCoalescing,
                ..
            })
    ) || !crate::compiled_component::contains_jsx(inner)
    {
        return;
    }
    let span = DUMMY_SP;
    **expr = Expr::JSXFragment(JSXFragment {
        span,
        opening: JSXOpeningFragment { span },
        closing: JSXClosingFragment { span },
        children: vec![JSXElementChild::JSXExprContainer(JSXExprContainer {
            span,
            expr: JSXExpr::Expr(expr.take()),
        })],
    });
}

pub(crate) fn keyed_branch(key: Expr, result: Expr) -> Expr {
    compiled_branch_factory(vec![return_expr(compiled_branch_case(key, result))])
}

pub(crate) fn keyed_native_branch(vt: &mut VaporTransform, element: &JSXElement) -> Option<Expr> {
    if crate::utils::is_component(&element.opening.name) || vt.is_once_context() {
        return None;
    }
    let key = extract_reactive_jsx_key_expr(element)?;
    let mut unkeyed = element.clone();
    crate::element_component::remove_jsx_attr_ident(&mut unkeyed.opening.attrs, "key");
    Some(keyed_branch(key, jsx_element_to_slot_expr(vt, &unkeyed)))
}

pub(crate) fn compiled_branch_result(vt: &mut VaporTransform, expr: &Expr) -> Option<Expr> {
    let source_inner = crate::utils::unwrap_expr(expr);
    let renderable_string = renderable_string_operand(vt, source_inner);
    let inner = renderable_string.as_ref().unwrap_or(source_inner);
    if let Expr::JSXElement(element) = inner
        && let Some(branch) = keyed_native_branch(vt, element)
    {
        return Some(branch);
    }
    match inner {
        Expr::JSXElement(element)
            if crate::element_component::build_compiled_dynamic_component_expr(vt, element)
                .is_some() =>
        {
            crate::element_component::build_compiled_dynamic_component_expr(vt, element)
        }
        Expr::JSXElement(element)
            if ((!crate::utils::is_component(&element.opening.name)
                && crate::element_children::is_compiled_safe_element(vt, element))
                || crate::element_component::is_compiled_component_element(vt, element)) =>
        {
            Some(jsx_element_to_slot_expr(vt, element))
        }
        // Component calls (including useComponent results) return a block
        // with a live props reader. Keep it mounted while the case is unchanged.
        Expr::JSXElement(element) if crate::utils::is_component(&element.opening.name) => {
            let block = jsx_element_to_slot_expr(vt, element);
            matches!(crate::utils::unwrap_expr(&block), Expr::Call(call)
                if matches!(call_callee_ident_name(call), Some("_$createComponent" | "_$compiledBranch")))
            .then_some(block)
        }
        Expr::JSXFragment(fragment)
            if crate::element_children::is_compiled_safe_fragment(vt, fragment) =>
        {
            Some(jsx_fragment_to_slot_expr(vt, fragment))
        }
        Expr::Call(call) if crate::element_children::compiled_list_call_is_safe(vt, call) => {
            let root = ident("_root");
            let mut stmts =
                vec![const_decl(root.clone(), call_ident("_$createDocumentFragment", vec![]))];
            if !crate::element_list::try_build_list_from_map(vt, &root, call, &mut stmts) {
                return None;
            }
            stmts.push(return_root(root));
            Some(compiled_root_from_stmts(stmts))
        }
        _ if is_compiled_slot_expr(vt, inner) => {
            Some(renderable_value_compiled_root_expr(vt, inner.clone()))
        }
        _ if is_static_empty_like(inner) => Some(empty_compiled_root_expr()),
        _ if crate::vapor::is_compiled_reactive_scalar_expr(
            vt,
            inner,
            &vt.current_scalar_constructor_shadows(),
        ) =>
        {
            if crate::vapor::is_compiled_text_value(vt, inner) {
                Some(scalar_compiled_root_expr(inner.clone()))
            } else {
                let value = string_call_operand(inner).unwrap_or_else(|| inner.clone());
                Some(renderable_value_compiled_root_expr(vt, value))
            }
        }
        Expr::Cond(_) | Expr::Bin(_) => try_make_compiled_branch_expr(vt, inner),
        _ => None,
    }
}

fn literal_sibling_branch_parts<'a>(expr: &'a Expr) -> Option<(&'a Expr, Expr, &'a Expr)> {
    let Expr::Bin(logical) = crate::utils::unwrap_expr(expr) else {
        return None;
    };
    if logical.op != BinaryOp::LogicalAnd {
        return None;
    }
    let Expr::Bin(equality) = crate::utils::unwrap_expr(logical.left.as_ref()) else {
        return None;
    };
    if equality.op != BinaryOp::EqEqEq {
        return None;
    }
    let Expr::Lit(literal) = crate::utils::unwrap_expr(equality.right.as_ref()) else {
        return None;
    };
    Some((
        crate::utils::unwrap_expr(equality.left.as_ref()),
        Expr::Lit(literal.clone()),
        logical.right.as_ref(),
    ))
}

fn same_literal_sibling_source(left: &Expr, right: &Expr) -> bool {
    match (crate::utils::unwrap_expr(left), crate::utils::unwrap_expr(right)) {
        (Expr::Ident(left), Expr::Ident(right)) => left.sym == right.sym,
        (Expr::Member(left), Expr::Member(right)) => {
            same_literal_sibling_source(left.obj.as_ref(), right.obj.as_ref())
                && match (&left.prop, &right.prop) {
                    (MemberProp::Ident(left), MemberProp::Ident(right)) => left.sym == right.sym,
                    (MemberProp::PrivateName(left), MemberProp::PrivateName(right)) => {
                        left.name == right.name
                    }
                    (MemberProp::Computed(left), MemberProp::Computed(right)) => {
                        same_literal_sibling_source(left.expr.as_ref(), right.expr.as_ref())
                    }
                    _ => false,
                }
        }
        (Expr::Call(left), Expr::Call(right)) if left.args.is_empty() && right.args.is_empty() => {
            match (&left.callee, &right.callee) {
                (Callee::Expr(left), Callee::Expr(right)) => {
                    same_literal_sibling_source(left.as_ref(), right.as_ref())
                }
                _ => false,
            }
        }
        (Expr::Lit(left), Expr::Lit(right)) => left == right,
        _ => false,
    }
}

pub(crate) fn try_make_compiled_literal_sibling_branch_expr(
    vt: &mut VaporTransform,
    exprs: &[&Expr],
) -> Option<Expr> {
    if exprs.len() < 2 || vt.current_function_is_async() {
        return None;
    }

    let mut probe = vt.clone();
    let (source, _, _) = literal_sibling_branch_parts(exprs[0])?;
    if !crate::vapor::is_compiled_reactive_scalar_expr(
        &probe,
        source,
        &probe.current_scalar_constructor_shadows(),
    ) {
        return None;
    }

    let value = ident("__rue_branch_value");
    let mut stmts = vec![const_decl(value.clone(), source.clone())];
    for expr in exprs {
        let (candidate_source, literal, result) = literal_sibling_branch_parts(expr)?;
        if !same_literal_sibling_source(source, candidate_source) {
            return None;
        }
        let case =
            compiled_branch_case(literal.clone(), compiled_branch_result(&mut probe, result)?);
        stmts.push(Stmt::If(IfStmt {
            span: DUMMY_SP,
            test: Box::new(Expr::Bin(BinExpr {
                span: DUMMY_SP,
                op: BinaryOp::EqEqEq,
                left: Box::new(Expr::Ident(value.clone())),
                right: Box::new(literal),
            })),
            cons: Box::new(return_expr(case)),
            alt: None,
        }));
    }
    stmts.push(return_expr(compiled_branch_case(Expr::Ident(value), empty_compiled_root_expr())));
    *vt = probe;
    Some(compiled_branch_factory(stmts))
}

// A branch can own a normal Vapor root even when some of its children need
// dynamic slots. Keep those slots inside the selected case so their updates
// do not replace the entire branch.
fn conditional_arm(vt: &mut VaporTransform, expr: &Expr, sibling_is_jsx: bool) -> Option<Expr> {
    let inner = crate::utils::unwrap_expr(expr);
    compiled_branch_result(vt, inner).or_else(|| {
        if vt.is_once_context() {
            return None;
        }
        match inner {
            Expr::JSXFragment(fragment) => Some(jsx_fragment_to_slot_expr(vt, fragment)),
            Expr::JSXElement(element) if !crate::utils::is_component(&element.opening.name) => {
                Some(jsx_element_to_slot_expr(vt, element))
            }
            Expr::Array(_) => jsx_expr_to_slot_expr(vt, inner),
            // Keep non-JSX values behind the same slot boundary regardless of
            // their expression syntax. A raw object is not a renderable child.
            _ if sibling_is_jsx
                && !matches!(inner, Expr::Object(_))
                && !crate::compiled_component::contains_jsx(inner) =>
            {
                Some(renderable_value_compiled_root_expr(vt, inner.clone()))
            }
            _ => None,
        }
    })
}

struct IifePrefixAnalysis {
    has_return: bool,
    bindings: HashSet<String>,
}

impl Visit for IifePrefixAnalysis {
    fn visit_function(&mut self, _: &Function) {}
    fn visit_arrow_expr(&mut self, _: &ArrowExpr) {}
    fn visit_class(&mut self, _: &Class) {}

    fn visit_return_stmt(&mut self, _: &ReturnStmt) {
        self.has_return = true;
    }

    fn visit_binding_ident(&mut self, binding: &BindingIdent) {
        self.bindings.insert(binding.id.sym.to_string());
    }

    fn visit_fn_decl(&mut self, decl: &FnDecl) {
        self.bindings.insert(decl.ident.sym.to_string());
    }

    fn visit_class_decl(&mut self, decl: &ClassDecl) {
        self.bindings.insert(decl.ident.sym.to_string());
    }
}

struct PrefixJsxDetector {
    found: bool,
}

impl Visit for PrefixJsxDetector {
    fn visit_jsx_element(&mut self, _: &JSXElement) {
        self.found = true;
    }

    fn visit_jsx_fragment(&mut self, _: &JSXFragment) {
        self.found = true;
    }
}

struct BranchCreateCaptureDetector<'a> {
    bindings: &'a HashSet<String>,
    inside_create: bool,
    captured: bool,
}

impl Visit for BranchCreateCaptureDetector<'_> {
    fn visit_key_value_prop(&mut self, prop: &KeyValueProp) {
        if self.captured {
            return;
        }
        let is_create = matches!(&prop.key, PropName::Ident(id) if id.sym.as_ref() == "create");
        if is_create && !self.inside_create {
            self.inside_create = true;
            prop.value.visit_with(self);
            self.inside_create = false;
            return;
        }
        prop.visit_children_with(self);
    }

    fn visit_ident(&mut self, ident: &Ident) {
        if self.inside_create && self.bindings.contains(ident.sym.as_ref()) {
            self.captured = true;
        }
    }

    fn visit_member_prop(&mut self, prop: &MemberProp) {
        if let MemberProp::Computed(computed) = prop {
            computed.visit_with(self);
        }
    }

    fn visit_prop_name(&mut self, name: &PropName) {
        if let PropName::Computed(computed) = name {
            computed.visit_with(self);
        }
    }
}

fn try_make_compiled_iife_branch_expr(vt: &mut VaporTransform, call: &CallExpr) -> Option<Expr> {
    if !call.args.is_empty() {
        return None;
    }
    let Callee::Expr(callee) = &call.callee else {
        return None;
    };
    let Expr::Arrow(arrow) = crate::utils::unwrap_expr(callee.as_ref()) else {
        return None;
    };
    if arrow.is_async || arrow.is_generator || !arrow.params.is_empty() {
        return None;
    }
    match arrow.body.as_ref() {
        BlockStmtOrExpr::Expr(body_expr) => try_make_compiled_branch_expr(vt, body_expr),
        BlockStmtOrExpr::BlockStmt(block) => {
            let (last, prefix) = block.stmts.split_last()?;
            let Stmt::Return(ReturnStmt { arg: Some(ret_expr), .. }) = last else {
                return None;
            };
            let mut analysis = IifePrefixAnalysis { has_return: false, bindings: HashSet::new() };
            let mut jsx_detector = PrefixJsxDetector { found: false };
            for stmt in prefix {
                stmt.visit_with(&mut analysis);
                stmt.visit_with(&mut jsx_detector);
                if analysis.has_return || jsx_detector.found {
                    return None;
                }
            }
            if analysis.bindings.iter().any(|name| name.starts_with("__rue_")) {
                return None;
            }
            let mut probe = vt.clone();
            let mut branch = try_make_compiled_branch_expr(&mut probe, ret_expr)?;
            if !analysis.bindings.is_empty() {
                let mut capture = BranchCreateCaptureDetector {
                    bindings: &analysis.bindings,
                    inside_create: false,
                    captured: false,
                };
                branch.visit_with(&mut capture);
                if capture.captured {
                    return None;
                }
            }
            if !prefix.is_empty() {
                let Expr::Call(branch_call) = &mut branch else {
                    return None;
                };
                let arg = branch_call.args.first_mut()?;
                let Expr::Arrow(selector) = arg.expr.as_mut() else {
                    return None;
                };
                let BlockStmtOrExpr::BlockStmt(selector_body) = selector.body.as_mut() else {
                    return None;
                };
                selector_body.stmts.splice(0..0, prefix.iter().cloned());
            }
            *vt = probe;
            Some(branch)
        }
    }
}

pub(crate) fn try_make_compiled_branch_expr(vt: &mut VaporTransform, expr: &Expr) -> Option<Expr> {
    if vt.current_function_is_async() {
        return None;
    }
    let shadows = vt.current_scalar_constructor_shadows();
    if crate::vapor::is_compiled_reactive_scalar_expr(vt, expr, &shadows) {
        return None;
    }
    match crate::utils::unwrap_expr(expr) {
        Expr::Cond(cond) => {
            let consequent = compiled_branch_case(
                Expr::Lit(Lit::Bool(Bool { span: DUMMY_SP, value: true })),
                conditional_arm(vt, &cond.cons, contains_jsx_in_expr(&cond.alt))?,
            );
            let alternate = compiled_branch_case(
                Expr::Lit(Lit::Bool(Bool { span: DUMMY_SP, value: false })),
                conditional_arm(vt, &cond.alt, contains_jsx_in_expr(&cond.cons))?,
            );
            Some(compiled_branch_factory(vec![
                Stmt::If(IfStmt {
                    span: DUMMY_SP,
                    test: cond.test.clone(),
                    cons: Box::new(return_expr(consequent)),
                    alt: None,
                }),
                return_expr(alternate),
            ]))
        }
        Expr::Bin(binary)
            if matches!(
                binary.op,
                BinaryOp::LogicalAnd | BinaryOp::LogicalOr | BinaryOp::NullishCoalescing
            ) =>
        {
            let dynamic_left = binary.op != BinaryOp::LogicalAnd
                && !is_static_empty_like(&binary.left)
                && !crate::vapor::is_compiled_reactive_scalar_expr(vt, &binary.left, &shadows);
            // The left operand may itself be a node, array or slot factory. Capture
            // it once in the selector and keep its identity separate from the fallback.
            if dynamic_left
                && (vt.is_once_context()
                    || !contains_jsx_in_expr(&binary.right)
                    || contains_jsx_in_expr(&binary.left))
            {
                return None;
            }
            let value = ident("__rue_branch_value");
            let value_expr = Expr::Ident(value.clone());
            let right = conditional_arm(vt, &binary.right, false)?;
            let mut stmts = vec![const_decl(value, *binary.left.clone())];
            match binary.op {
                BinaryOp::LogicalAnd => {
                    let right = compiled_branch_case(
                        Expr::Lit(Lit::Bool(Bool { span: DUMMY_SP, value: true })),
                        right,
                    );
                    stmts.push(Stmt::If(IfStmt {
                        span: DUMMY_SP,
                        test: Box::new(value_expr.clone()),
                        cons: Box::new(return_expr(right)),
                        alt: None,
                    }));
                    let is_number = Expr::Bin(BinExpr {
                        span: DUMMY_SP,
                        op: BinaryOp::LogicalOr,
                        left: Box::new(typeof_is(value_expr.clone(), "number")),
                        right: Box::new(typeof_is(value_expr.clone(), "bigint")),
                    });
                    stmts.push(Stmt::If(IfStmt {
                        span: DUMMY_SP,
                        test: Box::new(is_number),
                        cons: Box::new(return_expr(compiled_branch_case(
                            value_expr.clone(),
                            scalar_compiled_root_expr(value_expr),
                        ))),
                        alt: None,
                    }));
                    stmts.push(return_expr(compiled_branch_case(
                        Expr::Lit(Lit::Bool(Bool { span: DUMMY_SP, value: false })),
                        empty_compiled_root_expr(),
                    )));
                }
                BinaryOp::LogicalOr | BinaryOp::NullishCoalescing => {
                    let null = Expr::Lit(Lit::Null(Null { span: DUMMY_SP }));
                    let (test, fallback_key) = if binary.op == BinaryOp::LogicalOr {
                        (
                            value_expr.clone(),
                            Expr::Lit(Lit::Bool(Bool { span: DUMMY_SP, value: false })),
                        )
                    } else {
                        let present = Expr::Bin(BinExpr {
                            span: DUMMY_SP,
                            op: BinaryOp::NotEq,
                            left: Box::new(value_expr.clone()),
                            right: Box::new(null.clone()),
                        });
                        (present, null)
                    };
                    let selected = if dynamic_left {
                        renderable_value_compiled_root_expr(vt, value_expr.clone())
                    } else {
                        scalar_compiled_root_expr(value_expr.clone())
                    };
                    stmts.push(Stmt::If(IfStmt {
                        span: DUMMY_SP,
                        test: Box::new(test),
                        cons: Box::new(return_expr(compiled_branch_case(value_expr, selected))),
                        alt: None,
                    }));
                    stmts.push(return_expr(compiled_branch_case(fallback_key, right)));
                }
                _ => unreachable!(),
            }
            Some(compiled_branch_factory(stmts))
        }
        Expr::Call(call) => try_make_compiled_iife_branch_expr(vt, call),
        _ => None,
    }
}

pub(crate) fn compiled_branch_reader_from_handle(expr: &Expr) -> Option<Expr> {
    let Expr::Call(call) = crate::utils::unwrap_expr(expr) else {
        return None;
    };
    if call_callee_ident_name(call) != Some("_$compiledBranch") || call.args.len() != 1 {
        return None;
    }
    let arg = call.args.first()?;
    arg.spread.is_none().then(|| *arg.expr.clone())
}

pub(crate) fn try_make_compiled_branch_reader(
    vt: &mut VaporTransform,
    expr: &Expr,
) -> Option<Expr> {
    let handle = try_make_compiled_branch_expr(vt, expr)?;
    compiled_branch_reader_from_handle(&handle)
}

pub(crate) fn is_compiled_branch_expr(vt: &VaporTransform, expr: &Expr) -> bool {
    fn result_is_safe(vt: &VaporTransform, expr: &Expr) -> bool {
        let inner = crate::utils::unwrap_expr(expr);
        match inner {
            Expr::JSXElement(element) => {
                (crate::utils::is_component(&element.opening.name)
                    && crate::element_component::is_compiled_component_element(vt, element))
                    || (!crate::utils::is_component(&element.opening.name)
                        && extract_reactive_jsx_key_expr(element).is_none()
                        && crate::element_children::is_compiled_safe_element(vt, element))
            }
            Expr::JSXFragment(fragment) => {
                crate::element_children::is_compiled_safe_fragment(vt, fragment)
            }
            Expr::Call(call) => crate::element_children::compiled_list_call_is_safe(vt, call),
            _ if is_compiled_slot_expr(vt, inner) => true,
            _ if is_static_empty_like(inner) => true,
            _ if crate::vapor::is_compiled_reactive_scalar_expr(
                vt,
                inner,
                &vt.current_scalar_constructor_shadows(),
            ) =>
            {
                true
            }
            Expr::Cond(_) | Expr::Bin(_) => branch_is_safe(vt, inner),
            _ => false,
        }
    }

    fn branch_is_safe(vt: &VaporTransform, expr: &Expr) -> bool {
        if vt.current_function_is_async() {
            return false;
        }
        match crate::utils::unwrap_expr(expr) {
            Expr::Cond(cond) => {
                result_is_safe(vt, cond.cons.as_ref()) && result_is_safe(vt, cond.alt.as_ref())
            }
            Expr::Bin(binary)
                if matches!(
                    binary.op,
                    BinaryOp::LogicalAnd | BinaryOp::LogicalOr | BinaryOp::NullishCoalescing
                ) =>
            {
                // OR/nullish may return the left value itself. Only a proven scalar
                // can use scalar_compiled_root_expr; unknown renderables stay opaque.
                (binary.op == BinaryOp::LogicalAnd
                    || is_static_empty_like(binary.left.as_ref())
                    || crate::vapor::is_compiled_reactive_scalar_expr(
                        vt,
                        binary.left.as_ref(),
                        &vt.current_scalar_constructor_shadows(),
                    ))
                    && result_is_safe(vt, binary.right.as_ref())
            }
            Expr::Call(call) if call.args.is_empty() => {
                let Callee::Expr(callee) = &call.callee else {
                    return false;
                };
                let Expr::Arrow(arrow) = crate::utils::unwrap_expr(callee.as_ref()) else {
                    return false;
                };
                if arrow.is_async || arrow.is_generator || !arrow.params.is_empty() {
                    return false;
                }
                match arrow.body.as_ref() {
                    BlockStmtOrExpr::Expr(body_expr) => branch_is_safe(vt, body_expr),
                    BlockStmtOrExpr::BlockStmt(block) => {
                        let Some((Stmt::Return(ReturnStmt { arg: Some(ret_expr), .. }), prefix)) =
                            block.stmts.split_last()
                        else {
                            return false;
                        };
                        let mut analysis =
                            IifePrefixAnalysis { has_return: false, bindings: HashSet::new() };
                        let mut jsx_detector = PrefixJsxDetector { found: false };
                        for stmt in prefix {
                            stmt.visit_with(&mut analysis);
                            stmt.visit_with(&mut jsx_detector);
                            if analysis.has_return || jsx_detector.found {
                                return false;
                            }
                        }
                        analysis.bindings.is_empty() && branch_is_safe(vt, ret_expr)
                    }
                }
            }
            _ => false,
        }
    }

    branch_is_safe(vt, expr)
}

fn call_callee_ident_name(call: &CallExpr) -> Option<&str> {
    match &call.callee {
        Callee::Expr(expr) => match crate::utils::unwrap_expr(expr.as_ref()) {
            Expr::Ident(id) => Some(id.sym.as_ref()),
            _ => None,
        },
        _ => None,
    }
}

fn arrow_expr_body_expr(arrow: &ArrowExpr) -> Option<&Expr> {
    match arrow.body.as_ref() {
        BlockStmtOrExpr::Expr(expr) => Some(crate::utils::unwrap_expr(expr.as_ref())),
        _ => None,
    }
}

fn stmt_returns_jsx_renderable(stmt: &Stmt) -> bool {
    match stmt {
        Stmt::Return(ret) => {
            ret.arg.as_ref().map(|expr| expr_returns_jsx_renderable(expr.as_ref())).unwrap_or(false)
        }
        Stmt::Block(block) => block_returns_jsx_renderable(block),
        Stmt::If(if_stmt) => {
            stmt_returns_jsx_renderable(if_stmt.cons.as_ref())
                || if_stmt
                    .alt
                    .as_ref()
                    .map(|alt| stmt_returns_jsx_renderable(alt.as_ref()))
                    .unwrap_or(false)
        }
        Stmt::Switch(switch_stmt) => {
            switch_stmt.cases.iter().any(|case| case.cons.iter().any(stmt_returns_jsx_renderable))
        }
        Stmt::Try(try_stmt) => {
            block_returns_jsx_renderable(&try_stmt.block)
                || try_stmt
                    .handler
                    .as_ref()
                    .map(|handler| block_returns_jsx_renderable(&handler.body))
                    .unwrap_or(false)
                || try_stmt.finalizer.as_ref().map(block_returns_jsx_renderable).unwrap_or(false)
        }
        Stmt::While(while_stmt) => stmt_returns_jsx_renderable(while_stmt.body.as_ref()),
        Stmt::DoWhile(do_while_stmt) => stmt_returns_jsx_renderable(do_while_stmt.body.as_ref()),
        Stmt::For(for_stmt) => stmt_returns_jsx_renderable(for_stmt.body.as_ref()),
        Stmt::ForIn(for_in_stmt) => stmt_returns_jsx_renderable(for_in_stmt.body.as_ref()),
        Stmt::ForOf(for_of_stmt) => stmt_returns_jsx_renderable(for_of_stmt.body.as_ref()),
        Stmt::Labeled(labeled_stmt) => stmt_returns_jsx_renderable(labeled_stmt.body.as_ref()),
        _ => false,
    }
}

fn block_returns_jsx_renderable(block: &BlockStmt) -> bool {
    block.stmts.iter().any(stmt_returns_jsx_renderable)
}

fn expr_returns_jsx_renderable(expr: &Expr) -> bool {
    let inner = crate::utils::unwrap_expr(expr);
    match inner {
        Expr::JSXElement(_) | Expr::JSXFragment(_) => true,
        Expr::Array(array) => literal_array_is_closed(array),
        Expr::Cond(CondExpr { cons, alt, .. }) => {
            expr_returns_jsx_renderable(cons.as_ref()) || expr_returns_jsx_renderable(alt.as_ref())
        }
        Expr::Bin(BinExpr {
            op: BinaryOp::LogicalOr | BinaryOp::NullishCoalescing,
            left,
            right,
            ..
        }) => {
            expr_returns_jsx_renderable(left.as_ref())
                || expr_returns_jsx_renderable(right.as_ref())
        }
        Expr::Bin(BinExpr { op: BinaryOp::LogicalAnd, right, .. }) => {
            expr_returns_jsx_renderable(right.as_ref())
        }
        Expr::Call(call) => call_returns_jsx_renderable(call),
        _ => false,
    }
}

fn arrow_returns_jsx_renderable(expr: &Expr) -> bool {
    match crate::utils::unwrap_expr(expr) {
        Expr::Arrow(arrow) => match arrow.body.as_ref() {
            BlockStmtOrExpr::Expr(expr) => expr_returns_jsx_renderable(expr.as_ref()),
            BlockStmtOrExpr::BlockStmt(block) => block_returns_jsx_renderable(block),
        },
        Expr::Fn(fn_expr) => {
            fn_expr.function.body.as_ref().map(block_returns_jsx_renderable).unwrap_or(false)
        }
        _ => false,
    }
}

fn map_call_returns_jsx_renderable(call: &CallExpr) -> bool {
    let Callee::Expr(callee) = &call.callee else {
        return false;
    };

    let Expr::Member(MemberExpr { prop: MemberProp::Ident(prop_ident), .. }) =
        crate::utils::unwrap_expr(callee.as_ref())
    else {
        return false;
    };

    prop_ident.sym.as_ref() == "map"
        && call
            .args
            .first()
            .map(|arg| arrow_returns_jsx_renderable(arg.expr.as_ref()))
            .unwrap_or(false)
}

fn compiled_memo_call_returns_jsx_renderable(call: &CallExpr) -> bool {
    call_callee_ident_name(call) == Some("_$compiledMemo")
        && call
            .args
            .get(1)
            .map(|arg| arrow_returns_jsx_renderable(arg.expr.as_ref()))
            .unwrap_or(false)
}

fn hook_wrapped_call_returns_jsx_renderable(call: &CallExpr) -> bool {
    if call_callee_ident_name(call) != Some("_$compiledWithHookId") {
        return false;
    }

    call.args.get(1).map(|arg| arrow_returns_jsx_renderable(arg.expr.as_ref())).unwrap_or(false)
}

fn call_returns_jsx_renderable(call: &CallExpr) -> bool {
    compiled_memo_call_returns_jsx_renderable(call)
        || hook_wrapped_call_returns_jsx_renderable(call)
        || map_call_returns_jsx_renderable(call)
        || matches!(
            call_callee_ident_name(call),
            Some(
                "_$compiledRoot"
                    | "_$compiledStaticRoot"
                    | "_$compiledScalarRoot"
                    | "_$compiledBranch"
                    | "_$compiledFragmentRef"
                    | "_$compiledComponent"
            )
        )
        || match &call.callee {
            Callee::Expr(callee) => arrow_returns_jsx_renderable(callee.as_ref()),
            _ => false,
        }
}

fn compiled_memo_call_has_empty_deps(call: &CallExpr) -> bool {
    call_callee_ident_name(call) == Some("_$compiledMemo")
        && call.args.get(2).map(|arg| {
            matches!(crate::utils::unwrap_expr(arg.expr.as_ref()), Expr::Array(arr) if arr.elems.is_empty())
        }).unwrap_or(false)
}

fn hook_wrapped_call_has_empty_memo_deps(call: &CallExpr) -> bool {
    if call_callee_ident_name(call) != Some("_$compiledWithHookId") {
        return false;
    }

    let Some(runner) = call.args.get(1) else {
        return false;
    };
    let Expr::Arrow(arrow) = crate::utils::unwrap_expr(runner.expr.as_ref()) else {
        return false;
    };
    let Some(body_expr) = arrow_expr_body_expr(arrow) else {
        return false;
    };
    let Expr::Call(memo_call) = crate::utils::unwrap_expr(body_expr) else {
        return false;
    };
    compiled_memo_call_has_empty_deps(memo_call)
}

fn is_empty_deps_memoized_jsx_expr(expr: &Expr) -> bool {
    match crate::utils::unwrap_expr(expr) {
        Expr::Call(call) => {
            compiled_memo_call_has_empty_deps(call)
                || hook_wrapped_call_has_empty_memo_deps(call)
                || call.args.iter().any(|arg| is_empty_deps_memoized_jsx_expr(arg.expr.as_ref()))
        }
        Expr::Arrow(arrow) => {
            arrow_expr_body_expr(arrow).map(is_empty_deps_memoized_jsx_expr).unwrap_or(false)
        }
        Expr::Cond(CondExpr { cons, alt, .. }) => {
            is_empty_deps_memoized_jsx_expr(cons.as_ref())
                || is_empty_deps_memoized_jsx_expr(alt.as_ref())
        }
        Expr::Bin(BinExpr { left, right, .. }) => {
            is_empty_deps_memoized_jsx_expr(left.as_ref())
                || is_empty_deps_memoized_jsx_expr(right.as_ref())
        }
        _ => false,
    }
}

fn rewrite_arrow_expr_body_for_slot(vt: &mut VaporTransform, expr: &Expr) -> Option<Expr> {
    match crate::utils::unwrap_expr(expr) {
        Expr::Arrow(arrow) => {
            let body_expr = arrow_expr_body_expr(arrow)?;
            if !expr_returns_jsx_renderable(body_expr) {
                return None;
            }

            let mut next = arrow.clone();
            next.body =
                Box::new(BlockStmtOrExpr::Expr(Box::new(make_expr_for_slot(vt, body_expr))));
            Some(Expr::Arrow(next))
        }
        _ => None,
    }
}

fn rewrite_use_memo_call_for_slot(vt: &mut VaporTransform, call: &CallExpr) -> Option<Expr> {
    if call_callee_ident_name(call) != Some("_$compiledMemo") {
        return None;
    }

    let mut next = call.clone();
    let first = next.args.get_mut(1)?;
    let rewritten =
        vt.with_once_context(|vt| rewrite_arrow_expr_body_for_slot(vt, first.expr.as_ref()))?;
    *first.expr = rewritten;
    Some(Expr::Call(next))
}

fn rewrite_hook_wrapped_call_for_slot(vt: &mut VaporTransform, call: &CallExpr) -> Option<Expr> {
    if call_callee_ident_name(call) != Some("_$compiledWithHookId") {
        return None;
    }

    let mut next = call.clone();
    let runner = next.args.get_mut(1)?;
    let rewritten = rewrite_arrow_expr_body_for_slot(vt, runner.expr.as_ref())?;
    *runner.expr = rewritten;
    Some(Expr::Call(next))
}

fn rewrite_map_call_for_slot(vt: &mut VaporTransform, call: &CallExpr) -> Option<Expr> {
    if !map_call_returns_jsx_renderable(call) {
        return None;
    }

    let mut next = call.clone();
    let callback = next.args.first_mut()?;
    let Expr::Arrow(arrow) = crate::utils::unwrap_expr(callback.expr.as_ref()) else {
        return None;
    };
    let mut rewritten = arrow.clone();
    match rewritten.body.as_mut() {
        BlockStmtOrExpr::Expr(expr) => {
            **expr = make_expr_for_slot(vt, crate::utils::unwrap_expr(expr.as_ref()));
        }
        BlockStmtOrExpr::BlockStmt(block) => block.visit_mut_with(vt),
    }
    callback.expr = Box::new(Expr::Arrow(rewritten));
    Some(Expr::Call(next))
}

fn rewrite_call_for_slot(vt: &mut VaporTransform, call: &CallExpr) -> Option<Expr> {
    rewrite_use_memo_call_for_slot(vt, call)
        .or_else(|| rewrite_hook_wrapped_call_for_slot(vt, call))
        .or_else(|| rewrite_map_call_for_slot(vt, call))
        .or_else(|| {
            let Callee::Expr(callee) = &call.callee else {
                return None;
            };
            if !arrow_returns_jsx_renderable(callee.as_ref()) {
                return None;
            }
            let mut next = call.clone();
            let Callee::Expr(next_callee) = &mut next.callee else {
                return None;
            };
            *next_callee = Box::new(rewrite_arrow_expr_body_for_slot(vt, next_callee.as_ref())?);
            Some(Expr::Call(next))
        })
}

fn is_svg_tag(tag: &str) -> bool {
    matches!(
        tag,
        "svg"
            | "g"
            | "circle"
            | "ellipse"
            | "line"
            | "path"
            | "polygon"
            | "polyline"
            | "rect"
            | "text"
            | "tspan"
            | "defs"
            | "clipPath"
            | "mask"
            | "pattern"
            | "linearGradient"
            | "radialGradient"
            | "stop"
            | "use"
            | "symbol"
            | "marker"
            | "foreignObject"
    )
}

fn is_non_ref_member_expr(inner: &Expr) -> bool {
    match inner {
        Expr::Member(member) => match &member.prop {
            MemberProp::Ident(prop) => prop.sym.as_ref() != "value",
            _ => true,
        },
        _ => false,
    }
}

fn is_text_coercion_call_name(name: &str) -> bool {
    matches!(name, "String" | "Number" | "Boolean" | "BigInt" | "Date" | "parseInt" | "parseFloat")
}

pub(crate) fn is_accessor_get_call_expr(call: &CallExpr) -> bool {
    if !call.args.is_empty() {
        return false;
    }

    let Callee::Expr(callee) = &call.callee else {
        return false;
    };

    let Expr::Member(MemberExpr { prop: MemberProp::Ident(prop), .. }) =
        crate::utils::unwrap_expr(callee.as_ref())
    else {
        return false;
    };

    prop.sym.as_ref() == "get"
}

fn is_potentially_renderable_call_expr(call: &CallExpr) -> bool {
    if is_accessor_get_call_expr(call) {
        return true;
    }

    let Some(callee_name) = call_callee_ident_name(call) else {
        return false;
    };
    !is_text_coercion_call_name(callee_name)
}

pub(crate) fn is_opaque_renderable_call_expr(vt: &VaporTransform, call: &CallExpr) -> bool {
    if crate::reactive_provenance::scalar_call_result(&vt.plain_local_scopes, call) {
        return false;
    }
    if !is_potentially_renderable_call_expr(call) {
        return false;
    }
    if is_accessor_get_call_expr(call) {
        return true;
    }
    let Some(callee_name) = call_callee_ident_name(call) else {
        return false;
    };
    if vt.current_renderable_local_names().contains(callee_name) {
        return true;
    }
    !vt.current_plain_local_names().contains(callee_name)
}

pub(crate) fn is_proven_plain_call_expr(vt: &VaporTransform, expr: &Expr) -> bool {
    if crate::reactive_provenance::is_scalar_call(&vt.plain_local_scopes, expr) {
        return true;
    }
    let Expr::Call(call) = crate::utils::unwrap_expr(expr) else {
        return false;
    };
    let Some(callee_name) = call_callee_ident_name(call) else {
        return false;
    };
    vt.current_plain_local_names().contains(callee_name)
        && !vt.current_renderable_local_names().contains(callee_name)
}

pub(crate) fn is_known_renderable_call_expr(vt: &VaporTransform, expr: &Expr) -> bool {
    let Expr::Call(call) = crate::utils::unwrap_expr(expr) else {
        return false;
    };
    call_returns_jsx_renderable(call)
        || call_callee_ident_name(call)
            .map(|name| vt.current_renderable_local_names().contains(name))
            .unwrap_or(false)
}

fn arrow_returns_known_renderable(vt: &VaporTransform, expr: &Expr) -> bool {
    let Expr::Arrow(arrow) = crate::utils::unwrap_expr(expr) else {
        return false;
    };
    let BlockStmtOrExpr::Expr(body) = arrow.body.as_ref() else {
        return false;
    };
    let Expr::Call(call) = crate::utils::unwrap_expr(body.as_ref()) else {
        return false;
    };
    call_callee_ident_name(call)
        .map(|name| vt.current_renderable_local_names().contains(name))
        .unwrap_or(false)
}

fn map_call_returns_known_renderable(vt: &VaporTransform, call: &CallExpr) -> bool {
    let Callee::Expr(callee) = &call.callee else {
        return false;
    };
    let Expr::Member(MemberExpr { prop: MemberProp::Ident(prop), .. }) =
        crate::utils::unwrap_expr(callee.as_ref())
    else {
        return false;
    };
    prop.sym.as_ref() == "map"
        && call
            .args
            .first()
            .map(|arg| arrow_returns_known_renderable(vt, arg.expr.as_ref()))
            .unwrap_or(false)
}

fn expr_is_renderable_local_alias_source(
    inner: &Expr,
    known_renderable_locals: &HashSet<String>,
) -> bool {
    let unwrapped = crate::utils::unwrap_expr(inner);
    if crate::utils::is_static_empty_like(unwrapped) {
        return false;
    }

    match unwrapped {
        Expr::JSXElement(_) | Expr::JSXFragment(_) => true,
        Expr::Arrow(_) | Expr::Fn(_) => arrow_returns_jsx_renderable(unwrapped),
        Expr::Ident(id) => known_renderable_locals.contains(id.sym.as_ref()),
        Expr::Call(call) => {
            call_returns_jsx_renderable(call) || is_potentially_renderable_call_expr(call)
        }
        Expr::Cond(CondExpr { cons, alt, .. }) => {
            expr_is_renderable_local_alias_source(cons.as_ref(), known_renderable_locals)
                || expr_is_renderable_local_alias_source(alt.as_ref(), known_renderable_locals)
        }
        Expr::Bin(BinExpr {
            op: BinaryOp::LogicalAnd | BinaryOp::LogicalOr | BinaryOp::NullishCoalescing,
            left,
            right,
            ..
        }) => {
            expr_is_renderable_local_alias_source(left.as_ref(), known_renderable_locals)
                || expr_is_renderable_local_alias_source(right.as_ref(), known_renderable_locals)
        }
        _ => false,
    }
}

pub(crate) fn collect_renderable_local_alias_names<'a>(
    stmts: impl IntoIterator<Item = &'a Stmt>,
    outer_renderable_locals: &HashSet<String>,
) -> HashSet<String> {
    let mut known_renderable_locals = outer_renderable_locals.clone();
    let mut aliases = HashSet::new();

    for stmt in stmts {
        let Stmt::Decl(Decl::Var(var)) = stmt else {
            continue;
        };
        if var.kind != VarDeclKind::Const {
            continue;
        }

        for decl in &var.decls {
            let Pat::Ident(binding) = &decl.name else {
                continue;
            };
            let Some(init) = &decl.init else {
                continue;
            };

            if expr_is_renderable_local_alias_source(init.as_ref(), &known_renderable_locals) {
                let name = binding.id.sym.to_string();
                known_renderable_locals.insert(name.clone());
                aliases.insert(name);
            }
        }
    }

    aliases
}

fn is_proven_plain_return_expr(expr: &Expr) -> bool {
    match crate::utils::unwrap_expr(expr) {
        Expr::Lit(Lit::Str(_) | Lit::Bool(_) | Lit::Null(_) | Lit::Num(_) | Lit::BigInt(_)) => true,
        Expr::Ident(ident) => ident.sym.as_ref() == "undefined",
        Expr::Member(MemberExpr { prop: MemberProp::Ident(prop), .. })
            if prop.sym.as_ref() == "length" =>
        {
            true
        }
        Expr::Unary(unary) => !matches!(unary.op, UnaryOp::Delete),
        Expr::Bin(binary) => {
            !matches!(
                binary.op,
                BinaryOp::LogicalAnd | BinaryOp::LogicalOr | BinaryOp::NullishCoalescing
            ) || (is_proven_plain_return_expr(binary.left.as_ref())
                && is_proven_plain_return_expr(binary.right.as_ref()))
        }
        Expr::Cond(cond) => {
            is_proven_plain_return_expr(cond.cons.as_ref())
                && is_proven_plain_return_expr(cond.alt.as_ref())
        }
        Expr::Tpl(_) => true,
        Expr::Call(call) => {
            call_callee_ident_name(call).map(is_text_coercion_call_name).unwrap_or(false)
        }
        Expr::OptChain(chain) => match chain.base.as_ref() {
            OptChainBase::Call(call) => {
                matches!(
                    crate::utils::unwrap_expr(call.callee.as_ref()),
                    Expr::Ident(name) if is_text_coercion_call_name(name.sym.as_ref())
                )
            }
            OptChainBase::Member(_) => false,
        },
        _ => false,
    }
}

#[derive(Default)]
struct PlainFunctionReturns {
    saw_return: bool,
    all_plain: bool,
}

impl Visit for PlainFunctionReturns {
    fn visit_return_stmt(&mut self, ret: &ReturnStmt) {
        self.saw_return = true;
        self.all_plain &= ret.arg.as_deref().map(is_proven_plain_return_expr).unwrap_or(true);
    }

    fn visit_function(&mut self, _: &Function) {}

    fn visit_arrow_expr(&mut self, _: &ArrowExpr) {}
}

fn function_has_proven_plain_return(function: &Function) -> bool {
    let Some(body) = &function.body else {
        return false;
    };
    let mut returns = PlainFunctionReturns { saw_return: false, all_plain: true };
    body.visit_with(&mut returns);
    returns.saw_return && returns.all_plain
}

fn arrow_has_proven_plain_return(arrow: &ArrowExpr) -> bool {
    match arrow.body.as_ref() {
        BlockStmtOrExpr::Expr(expr) => is_proven_plain_return_expr(expr.as_ref()),
        BlockStmtOrExpr::BlockStmt(body) => {
            let mut returns = PlainFunctionReturns { saw_return: false, all_plain: true };
            body.visit_with(&mut returns);
            returns.saw_return && returns.all_plain
        }
    }
}

pub(crate) fn collect_plain_local_function_names<'a>(
    decls: impl IntoIterator<Item = &'a Decl>,
    renderable_names: &HashSet<String>,
) -> HashSet<String> {
    let mut names = HashSet::new();
    for decl in decls {
        match decl {
            Decl::Fn(function)
                if !renderable_names.contains(function.ident.sym.as_ref())
                    && function_has_proven_plain_return(&function.function) =>
            {
                names.insert(function.ident.sym.to_string());
            }
            Decl::Var(var) if var.kind == VarDeclKind::Const => {
                for declarator in &var.decls {
                    let Pat::Ident(binding) = &declarator.name else {
                        continue;
                    };
                    if renderable_names.contains(binding.id.sym.as_ref()) {
                        continue;
                    }
                    let Some(init) = declarator.init.as_deref() else {
                        continue;
                    };
                    if matches!(crate::utils::unwrap_expr(init), Expr::Arrow(arrow) if arrow_has_proven_plain_return(arrow))
                    {
                        names.insert(binding.id.sym.to_string());
                    }
                }
            }
            _ => {}
        }
    }
    names
}

fn is_opaque_member_expr(vt: &VaporTransform, member: &MemberExpr) -> bool {
    if is_non_ref_member_expr(&Expr::Member(member.clone())) {
        return true;
    }
    matches!(&member.prop, MemberProp::Ident(prop) if prop.sym.as_ref() == "value")
        && matches!(
            crate::utils::unwrap_expr(&member.obj),
            Expr::Ident(ident)
                if vt.reactive_kind(ident.sym.as_ref()).is_some()
                    && !crate::reactive_provenance::is_proven_scalar_ref(
                        &vt.plain_local_scopes,
                        ident.sym.as_ref(),
                    )
        )
}

fn contains_nested_opaque_renderable_expr(vt: &VaporTransform, inner: &Expr) -> bool {
    let unwrapped = crate::utils::unwrap_expr(inner);
    if crate::utils::is_static_empty_like(unwrapped) {
        return false;
    }

    match unwrapped {
        Expr::Ident(id) => {
            let name = id.sym.as_ref();
            if vt.current_renderable_local_names().contains(name) {
                true
            } else {
                !vt.current_plain_local_names().contains(name)
            }
        }
        // A property read from a plain local is not necessarily text. Component APIs
        // commonly carry JSX nodes in data records (for example `item.label`). Treat
        // non-ref member reads and unproven ref `.value` reads as opaque renderables
        // so the slot runtime can preserve nodes while still accepting scalar values.
        Expr::Member(member) => is_opaque_member_expr(vt, member),
        Expr::Call(call) => {
            is_opaque_renderable_call_expr(vt, call) || map_call_returns_known_renderable(vt, call)
        }
        Expr::Cond(CondExpr { cons, alt, .. }) => {
            contains_nested_opaque_renderable_expr(vt, cons.as_ref())
                || contains_nested_opaque_renderable_expr(vt, alt.as_ref())
        }
        Expr::Bin(BinExpr { op: BinaryOp::LogicalAnd, right, .. }) => {
            contains_nested_opaque_renderable_expr(vt, right.as_ref())
        }
        Expr::Bin(BinExpr {
            op: BinaryOp::LogicalOr | BinaryOp::NullishCoalescing,
            left,
            right,
            ..
        }) => {
            contains_nested_opaque_renderable_expr(vt, left.as_ref())
                || contains_nested_opaque_renderable_expr(vt, right.as_ref())
        }
        _ => false,
    }
}

fn contains_opaque_renderable_expr(vt: &VaporTransform, inner: &Expr) -> bool {
    let unwrapped = crate::utils::unwrap_expr(inner);
    if crate::utils::is_static_empty_like(unwrapped) {
        return false;
    }

    match unwrapped {
        Expr::Ident(id) => {
            let name = id.sym.as_ref();
            if vt.current_renderable_local_names().contains(name) {
                true
            } else {
                !vt.current_plain_local_names().contains(name)
            }
        }
        Expr::Member(member) => is_opaque_member_expr(vt, member),
        Expr::Call(call) => {
            is_opaque_renderable_call_expr(vt, call) || map_call_returns_known_renderable(vt, call)
        }
        Expr::Cond(CondExpr { cons, alt, .. }) => {
            contains_nested_opaque_renderable_expr(vt, cons.as_ref())
                || contains_nested_opaque_renderable_expr(vt, alt.as_ref())
        }
        Expr::Bin(BinExpr { op: BinaryOp::LogicalAnd, right, .. }) => {
            contains_nested_opaque_renderable_expr(vt, right.as_ref())
        }
        Expr::Bin(BinExpr {
            op: BinaryOp::LogicalOr | BinaryOp::NullishCoalescing,
            left,
            right,
            ..
        }) => {
            contains_nested_opaque_renderable_expr(vt, left.as_ref())
                || contains_nested_opaque_renderable_expr(vt, right.as_ref())
        }
        _ => false,
    }
}

pub(crate) fn logical_and_slot_expr(left: &Expr, cons: Expr, empty_fallback: Expr) -> Expr {
    let left_inner = crate::utils::unwrap_expr(left);
    match left_inner {
        Expr::Lit(Lit::Num(_) | Lit::BigInt(_)) => Expr::Cond(CondExpr {
            span: DUMMY_SP,
            test: Box::new(left.clone()),
            cons: Box::new(cons),
            alt: Box::new(left.clone()),
        }),
        Expr::Ident(id) if id.sym.as_ref() == "NaN" => Expr::Cond(CondExpr {
            span: DUMMY_SP,
            test: Box::new(left.clone()),
            cons: Box::new(cons),
            alt: Box::new(left.clone()),
        }),
        Expr::Lit(Lit::Bool(_) | Lit::Null(_) | Lit::Str(_)) => Expr::Cond(CondExpr {
            span: DUMMY_SP,
            test: Box::new(left.clone()),
            cons: Box::new(cons),
            alt: Box::new(empty_fallback),
        }),
        Expr::Ident(id) if id.sym.as_ref() == "undefined" => Expr::Cond(CondExpr {
            span: DUMMY_SP,
            test: Box::new(left.clone()),
            cons: Box::new(cons),
            alt: Box::new(empty_fallback),
        }),
        Expr::Ident(_) => {
            let is_numeric = Expr::Bin(BinExpr {
                span: DUMMY_SP,
                op: BinaryOp::LogicalOr,
                left: Box::new(typeof_is(left.clone(), "number")),
                right: Box::new(typeof_is(left.clone(), "bigint")),
            });
            let alt = Expr::Cond(CondExpr {
                span: DUMMY_SP,
                test: Box::new(is_numeric),
                cons: Box::new(left.clone()),
                alt: Box::new(empty_fallback),
            });
            Expr::Cond(CondExpr {
                span: DUMMY_SP,
                test: Box::new(left.clone()),
                cons: Box::new(cons),
                alt: Box::new(alt),
            })
        }
        _ => {
            let value = ident("__rue_branch_value");
            let value_expr = Expr::Ident(value.clone());
            let is_numeric = Expr::Bin(BinExpr {
                span: DUMMY_SP,
                op: BinaryOp::LogicalOr,
                left: Box::new(typeof_is(value_expr.clone(), "number")),
                right: Box::new(typeof_is(value_expr.clone(), "bigint")),
            });
            let alt = Expr::Cond(CondExpr {
                span: DUMMY_SP,
                test: Box::new(is_numeric),
                cons: Box::new(value_expr.clone()),
                alt: Box::new(empty_fallback),
            });
            let body = Expr::Cond(CondExpr {
                span: DUMMY_SP,
                test: Box::new(value_expr),
                cons: Box::new(cons),
                alt: Box::new(alt),
            });
            Expr::Call(CallExpr {
                span: DUMMY_SP,
                ctxt: SyntaxContext::empty(),
                callee: Callee::Expr(Box::new(Expr::Paren(ParenExpr {
                    span: DUMMY_SP,
                    expr: Box::new(Expr::Arrow(ArrowExpr {
                        span: DUMMY_SP,
                        ctxt: SyntaxContext::empty(),
                        params: vec![Pat::Ident(BindingIdent { id: value, type_ann: None })],
                        body: Box::new(BlockStmtOrExpr::Expr(Box::new(body))),
                        is_async: false,
                        is_generator: false,
                        type_params: None,
                        return_type: None,
                    })),
                }))),
                args: vec![ExprOrSpread { spread: None, expr: Box::new(left.clone()) }],
                type_args: None,
            })
        }
    }
}

/// 将任意表达式（可能包含 JSX、条件、逻辑运算）改写为用于插槽渲染的表达式：
/// - 若是 JSXElement / JSXFragment，则编译为 `_$compiledRoot(()=>{ ... })` 返回 DocumentFragment
/// - 若是三元表达式，则对 cons/alt 分支中的 JSX 进行同样改写
/// - 若是逻辑与（&&），对右侧为 JSX 的情况进行改写
/// - 其它情况保持原表达式
///   生成示例（参考 `tests/conditional_rendering*.rs`）：
/// - `cond ? <A/> : <B/>` => `cond ? _$compiledRoot(()=>{...}) : _$compiledRoot(()=>{...})`
/// - `ok && <X/>` => `ok ? _$compiledRoot(()=>{...}) : ""`
///
/// 设计动机：在表达式中内嵌 JSX 时，统一转化为可挂载块值以复用同一套插槽渲染路径，避免多种表达式形态下的分支爆炸。
pub fn make_expr_for_slot(vt: &mut VaporTransform, inner: &Expr) -> Expr {
    match inner {
        Expr::JSXElement(jsx_el) => {
            log::debug("element_expr: slot JSXElement");
            jsx_element_to_slot_expr(vt, jsx_el)
        }
        Expr::JSXFragment(frag) => {
            log::debug("element_expr: slot JSXFragment");
            jsx_fragment_to_slot_expr(vt, frag)
        }
        Expr::Array(array) => literal_array_fragment(array)
            .map(|fragment| jsx_fragment_to_slot_expr(vt, &fragment))
            .unwrap_or_else(|| inner.clone()),
        Expr::Cond(CondExpr { test, cons, alt, .. }) => {
            log::debug("element_expr: slot CondExpr");
            // 条件表达式：分支中若含 JSX，分别编译为 _$compiledRoot 片段
            let cons_inner = crate::utils::unwrap_expr(cons.as_ref());
            let alt_inner = crate::utils::unwrap_expr(alt.as_ref());
            // 每个分支独立判断：
            // - 直接 JSX：立即编译成 _$compiledRoot 片段；
            // - 间接 JSX（memoized/map 等）：递归规范；
            // - 静态空值：统一转成空字符串，避免 runtime 渲染 undefined/null。
            let new_cons: Expr = if let Some(slot_expr) = jsx_expr_to_slot_expr(vt, cons_inner) {
                slot_expr
            } else if expr_returns_jsx_renderable(cons_inner) {
                make_expr_for_slot(vt, cons_inner)
            } else if is_static_empty_like(cons_inner) {
                string_expr("")
            } else {
                *cons.clone()
            };
            let new_alt: Expr = if let Some(slot_expr) = jsx_expr_to_slot_expr(vt, alt_inner) {
                slot_expr
            } else if expr_returns_jsx_renderable(alt_inner) {
                make_expr_for_slot(vt, alt_inner)
            } else if is_static_empty_like(alt_inner) {
                string_expr("")
            } else {
                *alt.clone()
            };
            Expr::Cond(CondExpr {
                span: DUMMY_SP,
                test: test.clone(),
                cons: Box::new(new_cons),
                alt: Box::new(new_alt),
            })
        }
        Expr::Bin(BinExpr { op: BinaryOp::LogicalAnd, left, right, .. }) => {
            log::debug("element_expr: slot LogicalAnd");
            // 逻辑与：右侧为 JSX 则编译为 _$compiledRoot 片段；否则保持原表达式
            let right_inner = crate::utils::unwrap_expr(right.as_ref());
            let (new_cons, right_has_jsx): (Expr, bool) =
                if let Some(slot_expr) = jsx_expr_to_slot_expr(vt, right_inner) {
                    (slot_expr, true)
                } else if expr_returns_jsx_renderable(right_inner) {
                    (make_expr_for_slot(vt, right_inner), true)
                } else {
                    (*right.clone(), false)
                };
            if right_has_jsx {
                return logical_and_slot_expr(left.as_ref(), new_cons, string_expr(""));
            }
            let left_inner = crate::utils::unwrap_expr(left.as_ref());
            let new_alt: Expr = match left_inner {
                Expr::Lit(Lit::Num(_) | Lit::BigInt(_)) => *left.clone(),
                Expr::Ident(id) if id.sym.as_ref() == "NaN" => *left.clone(),
                _ => string_expr(""),
            };
            Expr::Cond(CondExpr {
                span: DUMMY_SP,
                test: left.clone(),
                cons: Box::new(new_cons),
                alt: Box::new(new_alt),
            })
        }
        Expr::Bin(BinExpr { op, left, right, .. })
            if matches!(op, BinaryOp::LogicalOr | BinaryOp::NullishCoalescing) =>
        {
            log::debug("element_expr: slot LogicalOr/NullishCoalescing");
            let left_inner = crate::utils::unwrap_expr(left.as_ref());
            let right_inner = crate::utils::unwrap_expr(right.as_ref());
            let new_left: Expr = if let Some(slot_expr) = jsx_expr_to_slot_expr(vt, left_inner) {
                slot_expr
            } else if expr_returns_jsx_renderable(left_inner) {
                make_expr_for_slot(vt, left_inner)
            } else {
                *left.clone()
            };
            let new_right: Expr = if let Some(slot_expr) = jsx_expr_to_slot_expr(vt, right_inner) {
                slot_expr
            } else if expr_returns_jsx_renderable(right_inner) {
                make_expr_for_slot(vt, right_inner)
            } else {
                *right.clone()
            };
            Expr::Bin(BinExpr {
                span: DUMMY_SP,
                op: *op,
                left: Box::new(new_left),
                right: Box::new(new_right),
            })
        }
        Expr::Call(call) if call_returns_jsx_renderable(call) => {
            log::debug("element_expr: slot CallExpr");
            // 对会返回 JSX 的调用做定向改写；无法识别时保持原调用，交给运行时兼容层。
            rewrite_call_for_slot(vt, call).unwrap_or_else(|| inner.clone())
        }
        _ => inner.clone(),
    }
}

pub fn contains_jsx_in_expr(inner_top: &Expr) -> bool {
    // 判定一个表达式是否包含 JSX：
    // - 直接是 JSXElement / JSXFragment
    // - 条件表达式分支包含 JSXElement / JSXFragment
    // - 逻辑与的右侧为 JSXElement / JSXFragment
    // - 外层括号包裹的这些情况
    match inner_top {
        Expr::JSXElement(_) | Expr::JSXFragment(_) => true,
        Expr::Array(array) => literal_array_is_closed(array),
        Expr::Cond(CondExpr { cons, alt, .. }) => {
            let cons_inner = crate::utils::unwrap_expr(cons.as_ref());
            let alt_inner = crate::utils::unwrap_expr(alt.as_ref());
            expr_returns_jsx_renderable(cons_inner) || expr_returns_jsx_renderable(alt_inner)
        }
        Expr::Bin(BinExpr {
            op: BinaryOp::LogicalOr | BinaryOp::NullishCoalescing,
            left,
            right,
            ..
        }) => {
            let left_inner = crate::utils::unwrap_expr(left.as_ref());
            let right_inner = crate::utils::unwrap_expr(right.as_ref());
            expr_returns_jsx_renderable(left_inner) || expr_returns_jsx_renderable(right_inner)
        }
        Expr::Bin(BinExpr { op: BinaryOp::LogicalAnd, right, .. }) => {
            let right_inner = crate::utils::unwrap_expr(right.as_ref());
            expr_returns_jsx_renderable(right_inner)
        }
        Expr::Call(call) => call_returns_jsx_renderable(call),
        Expr::Paren(ParenExpr { expr, .. }) => {
            let inner = crate::utils::unwrap_expr(expr.as_ref());
            match inner {
                Expr::JSXElement(_) | Expr::JSXFragment(_) => true,
                Expr::Array(array) => literal_array_is_closed(array),
                Expr::Cond(CondExpr { cons, alt, .. }) => {
                    let cons_inner = crate::utils::unwrap_expr(cons.as_ref());
                    let alt_inner = crate::utils::unwrap_expr(alt.as_ref());
                    expr_returns_jsx_renderable(cons_inner)
                        || expr_returns_jsx_renderable(alt_inner)
                }
                Expr::Bin(BinExpr {
                    op: BinaryOp::LogicalOr | BinaryOp::NullishCoalescing,
                    left,
                    right,
                    ..
                }) => {
                    let left_inner = crate::utils::unwrap_expr(left.as_ref());
                    let right_inner = crate::utils::unwrap_expr(right.as_ref());
                    expr_returns_jsx_renderable(left_inner)
                        || expr_returns_jsx_renderable(right_inner)
                }
                Expr::Bin(BinExpr { op: BinaryOp::LogicalAnd, right, .. }) => {
                    let right_inner = crate::utils::unwrap_expr(right.as_ref());
                    expr_returns_jsx_renderable(right_inner)
                }
                Expr::Call(call) => call_returns_jsx_renderable(call),
                _ => false,
            }
        }
        _ => false,
    }
}

// Only fixed-shape array literals can be expanded into JSX siblings. Dynamic
// arrays and spread entries still require a separate child capability.
fn literal_array_is_closed(array: &ArrayLit) -> bool {
    array.elems.iter().flatten().all(|entry| {
        entry.spread.is_none()
            && match crate::utils::unwrap_expr(entry.expr.as_ref()) {
                Expr::Array(nested) => literal_array_is_closed(nested),
                Expr::Object(_) => false,
                _ => true,
            }
    })
}

fn literal_array_fragment(array: &ArrayLit) -> Option<JSXFragment> {
    if !literal_array_is_closed(array) {
        return None;
    }
    fn append(array: &ArrayLit, children: &mut Vec<JSXElementChild>) {
        for entry in array.elems.iter().flatten() {
            let expr = crate::utils::unwrap_expr(entry.expr.as_ref());
            if let Expr::Array(nested) = expr {
                append(nested, children);
            } else {
                children.push(JSXElementChild::JSXExprContainer(JSXExprContainer {
                    span: DUMMY_SP,
                    expr: JSXExpr::Expr(Box::new(expr.clone())),
                }));
            }
        }
    }
    let mut children = Vec::new();
    append(array, &mut children);
    Some(JSXFragment {
        span: DUMMY_SP,
        opening: JSXOpeningFragment { span: DUMMY_SP },
        children,
        closing: JSXClosingFragment { span: DUMMY_SP },
    })
}

// A map that reaches this fallback has already failed the compiled list
// lowering contract.
fn reject_unsupported_child_value(inner: &Expr) -> bool {
    let unsupported = match crate::utils::unwrap_expr(inner) {
        Expr::Object(_) | Expr::Array(_) => true,
        Expr::Call(call) => {
            matches!(
                &call.callee,
                Callee::Expr(callee) if matches!(
                    crate::utils::unwrap_expr(callee),
                    Expr::Member(member) if matches!(&member.prop, MemberProp::Ident(prop) if prop.sym == "map")
                )
            ) && !call_returns_jsx_renderable(call)
        }
        _ => false,
    };
    if unsupported {
        let message = "Rue children value requires a compiled scalar, block, or slot factory";
        if swc_core::common::errors::HANDLER.is_set() {
            swc_core::common::errors::HANDLER.with(|handler| {
                handler.struct_span_err(swc_core::common::Spanned::span(inner), message).emit();
            });
        } else {
            panic!("{message}");
        }
    }
    unsupported
}

pub fn emit_element_expr_container_child(
    vt: &mut VaporTransform,
    el_ident: &Ident,
    ec: &JSXExprContainer,
    stmts: &mut Vec<Stmt>,
) {
    log::debug("element_expr: emit container child");
    // 处理元素子节点中的表达式容器：
    // - 若为 `obj.map(cb)` 且回调返回 JSX，生成 compiled keyed row factory
    // - 若为 `props.children` 或普通插槽，生成单个注释并以 compiled slot ABI 渲染
    // - 若表达式包含 JSX（条件/逻辑），统一改写为可挂载槽值再作为插槽渲染
    // - 若不含 JSX：
    //   - 父标签为 `style`：直接设置一次或 watch 更新 `textContent`
    //   - 其它：使用包装元素（`text`/`span`）并 watch 更新 `textContent`
    // 生成代码参考：`tests/spec14.rs`、`tests/lists_and_keys*.rs`
    match &ec.expr {
        JSXExpr::JSXEmptyExpr(_) => {}
        JSXExpr::Expr(expr) => {
            let inner = crate::utils::unwrap_expr(expr.as_ref());
            // A literal JSX child array has a fixed shape. Emit its entries as
            // ordinary siblings so each reactive entry keeps its own binding.
            if let Expr::Array(array) = inner
                && let Some(fragment) = literal_array_fragment(array)
            {
                crate::element_children::emit_element_children(
                    vt,
                    el_ident,
                    &fragment.children,
                    stmts,
                );
                return;
            }
            let list_stmt_start = stmts.len();
            if let Expr::Call(call) = inner.clone()
                && crate::element_list::try_build_list_from_map(vt, el_ident, &call, stmts)
                && stmts.len() > list_stmt_start
            {
                log::debug("element_expr: list map path");
                // map(JSX) 已经被列表模块完整接管，后续不再当普通表达式处理。
                return;
            }

            if reject_unsupported_child_value(inner) {
                return;
            }
            let source_expr = crate::utils::unwrap_expr(expr.as_ref());
            let inner_expr =
                renderable_string_operand(vt, source_expr).unwrap_or_else(|| source_expr.clone());
            // 识别任意对象的 .children 作为插槽（不再局限 props.children）
            if crate::utils::is_children_member_expr(&inner_expr)
                || crate::element_expr::is_compiled_slot_expr(vt, &inner_expr)
            {
                log::debug("element_expr: children member expr (slot)");
                let is_children = true;
                crate::element_slot::render_between_for_slot(
                    vt,
                    el_ident,
                    &inner_expr,
                    is_children,
                    stmts,
                );
            } else {
                let inner_top = crate::utils::unwrap_expr(&inner_expr).clone();
                let contains_jsx = crate::element_expr::contains_jsx_in_expr(&inner_top);
                let parent_tag = vt.el_tag_by_ident.get(&el_ident.sym.to_string()).cloned();
                let parent_is_style = matches!(parent_tag.as_deref(), Some("style"));
                let parent_is_svg = parent_tag.as_deref().map(is_svg_tag).unwrap_or(false);
                let is_proven_scalar = crate::vapor::is_compiled_reactive_scalar_expr(
                    vt,
                    &inner_top,
                    &vt.current_scalar_constructor_shadows(),
                );
                let is_opaque_renderable_expr = !is_proven_scalar
                    && crate::element_expr::contains_opaque_renderable_expr(vt, &inner_top);
                if contains_jsx || (!parent_is_style && !parent_is_svg && is_opaque_renderable_expr)
                {
                    // 含 JSX 或“可能返回可挂载内容”的不透明表达式走 slot path；
                    // style/svg 文本环境例外，那里表达式更可能是纯文本内容。
                    log::debug("element_expr: renderable-like expr -> slot");
                    if let Some(compiled_branch) = try_make_compiled_branch_expr(vt, &inner_top) {
                        crate::element_slot::render_compiled_branch_for_slot(
                            vt,
                            el_ident,
                            &compiled_branch,
                            stmts,
                        );
                        return;
                    }
                    let expr_for_slot = crate::element_expr::make_expr_for_slot(vt, &inner_top);
                    let render_once = is_empty_deps_memoized_jsx_expr(&inner_top)
                        || is_empty_deps_memoized_jsx_expr(&expr_for_slot);
                    if render_once {
                        // 空依赖 memo wrapper 包住的 JSX 在语义上只创建一次，可直接一次性渲染。
                        crate::element_slot::render_once_for_slot(
                            vt,
                            el_ident,
                            &expr_for_slot,
                            stmts,
                        );
                    } else {
                        crate::element_slot::render_between_for_slot(
                            vt,
                            el_ident,
                            &expr_for_slot,
                            false,
                            stmts,
                        );
                    }
                } else {
                    log::debug("element_expr: text content path");
                    if matches!(parent_tag.as_deref(), Some("style")) {
                        // <style>{css}</style> 不能插入包装节点，只能直接改 style 元素的 textContent。
                        if crate::utils::is_static_empty_like(&inner_expr) {
                            let set_text = Expr::Call(CallExpr {
                                span: DUMMY_SP,
                                callee: Callee::Expr(Box::new(Expr::Ident(ident(
                                    "_$settextContent",
                                )))),
                                args: vec![
                                    ExprOrSpread {
                                        spread: None,
                                        expr: Box::new(Expr::Ident(el_ident.clone())),
                                    },
                                    ExprOrSpread {
                                        spread: None,
                                        expr: Box::new(Expr::Lit(Lit::Str(Str {
                                            span: DUMMY_SP,
                                            value: "".into(),
                                            raw: None,
                                        }))),
                                    },
                                ],
                                type_args: None,
                                ctxt: SyntaxContext::empty(),
                            });
                            stmts.push(Stmt::Expr(ExprStmt {
                                span: DUMMY_SP,
                                expr: Box::new(set_text),
                            }));
                        } else if crate::utils::is_static_text_literal(&inner_expr) {
                            if let Some(val_expr) =
                                crate::utils::get_static_text_literal_expr(&inner_expr)
                            {
                                let set_text = Expr::Call(CallExpr {
                                    span: DUMMY_SP,
                                    callee: Callee::Expr(Box::new(Expr::Ident(ident(
                                        "_$settextContent",
                                    )))),
                                    args: vec![
                                        ExprOrSpread {
                                            spread: None,
                                            expr: Box::new(Expr::Ident(el_ident.clone())),
                                        },
                                        ExprOrSpread { spread: None, expr: Box::new(val_expr) },
                                    ],
                                    type_args: None,
                                    ctxt: SyntaxContext::empty(),
                                });
                                stmts.push(Stmt::Expr(ExprStmt {
                                    span: DUMMY_SP,
                                    expr: Box::new(set_text),
                                }));
                            }
                        } else {
                            let set_text = Expr::Call(CallExpr {
                                span: DUMMY_SP,
                                callee: Callee::Expr(Box::new(Expr::Ident(ident(
                                    "_$settextContent",
                                )))),
                                args: vec![
                                    ExprOrSpread {
                                        spread: None,
                                        expr: Box::new(Expr::Ident(el_ident.clone())),
                                    },
                                    ExprOrSpread {
                                        spread: None,
                                        expr: Box::new(inner_expr.clone()),
                                    },
                                ],
                                type_args: None,
                                ctxt: SyntaxContext::empty(),
                            });
                            if vt.is_once_context() {
                                stmts.push(Stmt::Expr(ExprStmt {
                                    span: DUMMY_SP,
                                    expr: Box::new(set_text),
                                }));
                                return;
                            }
                            let arrow = Expr::Arrow(ArrowExpr {
                                span: DUMMY_SP,
                                params: vec![],
                                body: Box::new(BlockStmtOrExpr::BlockStmt(BlockStmt {
                                    span: DUMMY_SP,
                                    ctxt: SyntaxContext::empty(),
                                    stmts: vec![Stmt::Expr(ExprStmt {
                                        span: DUMMY_SP,
                                        expr: Box::new(set_text),
                                    })],
                                })),
                                is_async: false,
                                is_generator: false,
                                type_params: None,
                                return_type: None,
                                ctxt: SyntaxContext::empty(),
                            });
                            let watch = call_ident("effect", vec![arrow]);
                            stmts.push(Stmt::Expr(ExprStmt {
                                span: DUMMY_SP,
                                expr: Box::new(watch),
                            }));
                        }
                    } else {
                        crate::element_text::render_text_between_with_watch(
                            vt,
                            el_ident,
                            &inner_expr,
                            stmts,
                        );
                    }
                }
            }
        }
    }
}

pub(crate) fn emit_element_expr_container_child_at(
    vt: &mut VaporTransform,
    parent: &Ident,
    anchor: &Ident,
    ec: &JSXExprContainer,
    stmts: &mut Vec<Stmt>,
) {
    let JSXExpr::Expr(expr) = &ec.expr else {
        return;
    };
    let source_inner = crate::utils::unwrap_expr(expr.as_ref());
    let renderable_string = renderable_string_operand(vt, source_inner);
    let inner = renderable_string.as_ref().unwrap_or(source_inner);
    if let Expr::Array(array) = inner
        && let Some(fragment) = literal_array_fragment(array)
    {
        let slot = jsx_fragment_to_slot_expr(vt, &fragment);
        crate::element_slot::render_between_for_slot_at(vt, parent, anchor, &slot, stmts);
        return;
    }
    if renderable_string.is_none() && crate::vapor::is_compiled_text_container(vt, ec) {
        let text = vt.next_el_ident();
        stmts.push(const_decl(
            text.clone(),
            call_ident("_$compiledCreateTextNode", vec![string_expr("")]),
        ));
        stmts.push(Stmt::Expr(ExprStmt {
            span: DUMMY_SP,
            expr: Box::new(call_member(
                parent.clone(),
                "replaceChild",
                vec![Expr::Ident(text.clone()), Expr::Ident(anchor.clone())],
            )),
        }));
        crate::vapor::emit_compiled_text_effect(vt, &text, ec, stmts);
        return;
    }
    let list_stmt_start = stmts.len();
    if let Expr::Call(call) = inner
        && crate::element_list::try_build_list_from_map_at(vt, parent, anchor, call, stmts)
        && stmts.len() > list_stmt_start
    {
        return;
    }

    if reject_unsupported_child_value(inner) {
        return;
    }
    let is_children = crate::utils::is_children_member_expr(inner);
    if !is_children && let Some(compiled_branch) = try_make_compiled_branch_expr(vt, inner) {
        crate::element_slot::render_compiled_branch_for_slot_at(
            vt,
            parent,
            &Expr::Ident(anchor.clone()),
            &compiled_branch,
            stmts,
        );
        return;
    }
    let expr_for_slot = if is_children { inner.clone() } else { make_expr_for_slot(vt, inner) };
    let render_once =
        is_empty_deps_memoized_jsx_expr(inner) || is_empty_deps_memoized_jsx_expr(&expr_for_slot);
    if render_once {
        crate::element_slot::render_once_for_slot_at(vt, parent, anchor, &expr_for_slot, stmts);
    } else {
        crate::element_slot::render_between_for_slot_at(vt, parent, anchor, &expr_for_slot, stmts);
    }
}

/// JSX-valued component props use the compiled slot-factory ABI. Preserve that
/// renderable capability when a component defensively writes `String(prop)` in
/// a JSX child position; scalar values still flow through the same slot
/// normalization and are rendered as text.
pub(crate) fn renderable_string_operand(vt: &VaporTransform, expr: &Expr) -> Option<Expr> {
    let operand = string_call_operand(expr)?;
    if matches!(
        crate::utils::unwrap_expr(&operand),
        Expr::Member(MemberExpr {
            prop: MemberProp::Ident(property),
            ..
        }) if property.sym == *"value"
    ) {
        return None;
    }
    let Expr::Call(call) = crate::utils::unwrap_expr(expr) else { unreachable!() };
    let Callee::Expr(callee) = &call.callee else { unreachable!() };
    let Expr::Ident(name) = crate::utils::unwrap_expr(callee.as_ref()) else { unreachable!() };
    if vt.current_scalar_constructor_shadows().contains(name.sym.as_ref()) {
        return None;
    }

    struct PropRead<'a> {
        vt: &'a VaporTransform,
        renderable_names: HashSet<String>,
        found: bool,
    }
    impl Visit for PropRead<'_> {
        fn visit_ident(&mut self, ident: &Ident) {
            self.found |= ident.sym.starts_with("_$rowItem")
                || self.renderable_names.contains(ident.sym.as_ref())
                || self.vt.reactive_kind(ident.sym.as_ref()).is_some_and(|kind| {
                    matches!(
                        kind,
                        crate::reactive_provenance::ReactiveKind::PropsValue
                            | crate::reactive_provenance::ReactiveKind::RenderableRefLike
                    )
                });
        }

        fn visit_member_expr(&mut self, member: &MemberExpr) {
            if let Expr::Call(call) = crate::utils::unwrap_expr(member.obj.as_ref())
                && call.args.is_empty()
                && matches!(&call.callee, Callee::Expr(callee)
                    if matches!(crate::utils::unwrap_expr(callee.as_ref()), Expr::Member(accessor)
                        if matches!(&accessor.prop, MemberProp::Ident(property)
                            if property.sym.as_ref() == "get")))
            {
                self.found = true;
            }
            member.visit_children_with(self);
        }

        fn visit_call_expr(&mut self, call: &CallExpr) {
            self.found |= is_compiled_props_get_call(call)
                || crate::compiled_component::is_static_prop_get_call(call);
            call.visit_children_with(self);
        }
    }

    let mut read =
        PropRead { vt, renderable_names: vt.current_renderable_local_names(), found: false };
    operand.visit_with(&mut read);
    read.found.then(|| {
        // User-written String(value) displays nullish and boolean scalars
        // while still accepting a JSX factory as a named prop.
        call_ident("_$compiledValueFactory", vec![operand, Expr::Lit(Lit::Bool(true.into()))])
    })
}

pub(crate) fn string_call_operand(expr: &Expr) -> Option<Expr> {
    let Expr::Call(call) = crate::utils::unwrap_expr(expr) else {
        return None;
    };
    let Callee::Expr(callee) = &call.callee else {
        return None;
    };
    let Expr::Ident(name) = crate::utils::unwrap_expr(callee.as_ref()) else {
        return None;
    };
    if name.sym != *"String" || call.args.len() != 1 || call.args[0].spread.is_some() {
        return None;
    }
    Some(crate::utils::unwrap_expr(call.args[0].expr.as_ref()).clone())
}

pub(crate) fn is_compiled_props_get_call(call: &CallExpr) -> bool {
    matches!(&call.callee, Callee::Expr(callee)
        if matches!(crate::utils::unwrap_expr(callee.as_ref()), Expr::Ident(name)
            if name.sym == *"_$compiledPropsGet"))
        && call.args.len() == 2
        && call.args.iter().all(|arg| arg.spread.is_none())
}

pub(crate) fn normalize_renderable_string_factories(module: &mut Module) {
    struct Normalizer;

    impl VisitMut for Normalizer {
        fn visit_mut_call_expr(&mut self, call: &mut CallExpr) {
            call.visit_mut_children_with(self);
            let is_value_factory = matches!(&call.callee, Callee::Expr(callee)
                if matches!(crate::utils::unwrap_expr(callee.as_ref()), Expr::Ident(name)
                    if name.sym == *"_$compiledValueFactory"));
            if !is_value_factory || call.args.len() != 1 || call.args[0].spread.is_some() {
                return;
            }
            let Some(operand) = string_call_operand(call.args[0].expr.as_ref()) else {
                return;
            };

            struct CompiledPropRead(bool);
            impl Visit for CompiledPropRead {
                fn visit_call_expr(&mut self, call: &CallExpr) {
                    self.0 |= crate::compiled_component::is_static_prop_get_call(call)
                        || is_compiled_props_get_call(call);
                    call.visit_children_with(self);
                }
            }
            let mut read = CompiledPropRead(false);
            operand.visit_with(&mut read);
            if read.0 {
                call.args.push(ExprOrSpread::from(Box::new(Expr::Lit(Lit::Bool(true.into())))));
                call.args[0].expr = Box::new(operand);
            }
        }
    }

    module.visit_mut_with(&mut Normalizer);
}

#[cfg(test)]
#[path = "element_expr_tests.rs"]
mod tests;
