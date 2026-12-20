//! Capture direct JSX reads before props lowering replaces them with signal reads.
//! Keep the evidence on the source container, not the generated signal's name.
use std::collections::{HashMap, HashSet};

use swc_core::common::Span;
use swc_core::ecma::ast::*;
use swc_core::ecma::visit::{Visit, VisitWith};

#[derive(Default)]
struct Types<'a> {
    objects: HashMap<Id, &'a [TsTypeElement]>,
    fc: HashSet<Id>,
}

impl Types<'_> {
    fn members<'a>(&'a self, ty: &'a TsType) -> Option<&'a [TsTypeElement]> {
        match ty {
            TsType::TsTypeLit(lit) => Some(&lit.members),
            TsType::TsTypeRef(reference) if reference.type_params.is_none() => {
                let TsEntityName::Ident(id) = &reference.type_name else { return None };
                self.objects.get(&id.to_id()).copied()
            }
            _ => None,
        }
    }

    fn fc_props<'a>(&self, binding: &'a Pat) -> Option<&'a TsType> {
        let Pat::Ident(binding) = binding else { return None };
        let TsType::TsTypeRef(reference) = binding.type_ann.as_ref()?.type_ann.as_ref() else {
            return None;
        };
        let TsEntityName::Ident(id) = &reference.type_name else { return None };
        if !self.fc.contains(&id.to_id()) {
            return None;
        }
        let [props] = reference.type_params.as_ref()?.params.as_slice() else { return None };
        Some(props)
    }

    fn record(
        &self,
        pat: Option<&Pat>,
        contextual: Option<&TsType>,
        body: &impl VisitWith<Reads>,
        spans: &mut HashSet<Span>,
    ) {
        let Some(Pat::Ident(binding)) = pat else { return };
        let ty = binding.type_ann.as_ref().map(|ann| ann.type_ann.as_ref()).or(contextual);
        let Some(members) = ty.and_then(|ty| self.members(ty)) else { return };
        let fields: HashSet<_> = members
            .iter()
            .filter_map(|member| {
                let TsTypeElement::TsPropertySignature(prop) = member else { return None };
                let Expr::Ident(key) = prop.key.as_ref() else { return None };
                if prop.optional || prop.computed {
                    return None;
                }
                matches!(prop.type_ann.as_deref()?.type_ann.as_ref(),
                    TsType::TsKeywordType(kw) if kw.kind == TsKeywordTypeKind::TsStringKeyword
                )
                .then(|| key.sym.to_string())
            })
            .collect();
        if fields.is_empty() {
            return;
        }
        let mut reads =
            Reads { props: binding.id.to_id(), fields, spans: HashSet::new(), shadowed: false };
        body.visit_with(&mut reads);
        if !reads.shadowed {
            spans.extend(reads.spans);
        }
    }
}

struct Reads {
    props: Id,
    fields: HashSet<String>,
    spans: HashSet<Span>,
    shadowed: bool,
}

impl Visit for Reads {
    fn visit_function(&mut self, _: &Function) {}
    fn visit_arrow_expr(&mut self, _: &ArrowExpr) {}
    fn visit_class(&mut self, _: &Class) {}
    fn visit_binding_ident(&mut self, binding: &BindingIdent) {
        self.shadowed |= binding.id.to_id() == self.props;
    }
    fn visit_jsx_element_child(&mut self, child: &JSXElementChild) {
        if let JSXElementChild::JSXExprContainer(container) = child
            && let JSXExpr::Expr(expr) = &container.expr
            && let Expr::Member(member) = expr.as_ref()
            && let Expr::Ident(object) = member.obj.as_ref()
            && object.to_id() == self.props
            && let MemberProp::Ident(key) = &member.prop
            && self.fields.contains(key.sym.as_ref())
            && !container.span.is_dummy()
        {
            self.spans.insert(container.span);
        }
        child.visit_children_with(self);
    }
}

pub(crate) fn collect(program: &Program) -> HashSet<Span> {
    let mut spans = HashSet::new();
    let Program::Module(module) = program else { return spans };
    let mut types = Types::default();
    let mut declarations = Vec::new();
    for item in &module.body {
        match item {
            ModuleItem::ModuleDecl(ModuleDecl::Import(import))
                if import.src.value == *"@rue-js/rue" =>
            {
                for spec in &import.specifiers {
                    if let ImportSpecifier::Named(named) = spec
                        && named
                            .imported
                            .as_ref()
                            .map_or(named.local.sym.as_ref() == "FC", |name| {
                                name.atom().as_ref().as_ref() == "FC"
                            })
                    {
                        types.fc.insert(named.local.to_id());
                    }
                }
            }
            ModuleItem::Stmt(Stmt::Decl(decl))
            | ModuleItem::ModuleDecl(ModuleDecl::ExportDecl(ExportDecl { decl, .. })) => {
                match decl {
                    Decl::TsTypeAlias(alias) if alias.type_params.is_none() => {
                        if let TsType::TsTypeLit(lit) = alias.type_ann.as_ref() {
                            types.objects.insert(alias.id.to_id(), &lit.members);
                        }
                    }
                    Decl::TsInterface(interface) if interface.type_params.is_none() => {
                        types.objects.insert(interface.id.to_id(), &interface.body.body);
                    }
                    _ => {}
                }
                declarations.push(decl);
            }
            _ => {}
        }
    }
    let record_fn = |function: &Function, contextual, spans: &mut HashSet<Span>| {
        if function.type_params.is_none()
            && let Some(body) = &function.body
        {
            types.record(function.params.first().map(|p| &p.pat), contextual, body, spans);
        }
    };
    let record_expr = |expr: &Expr, contextual, spans: &mut HashSet<Span>| match expr {
        Expr::Arrow(arrow) if arrow.type_params.is_none() => {
            types.record(arrow.params.first(), contextual, arrow.body.as_ref(), spans)
        }
        Expr::Fn(func) => record_fn(&func.function, contextual, spans),
        _ => {}
    };
    for decl in declarations {
        match decl {
            Decl::Fn(func) => record_fn(&func.function, None, &mut spans),
            Decl::Var(var) => {
                for decl in &var.decls {
                    if let Some(init) = &decl.init {
                        record_expr(init, types.fc_props(&decl.name), &mut spans);
                    }
                }
            }
            _ => {}
        }
    }
    for item in &module.body {
        match item {
            ModuleItem::ModuleDecl(ModuleDecl::ExportDefaultDecl(ExportDefaultDecl {
                decl: DefaultDecl::Fn(func),
                ..
            })) => record_fn(&func.function, None, &mut spans),
            ModuleItem::ModuleDecl(ModuleDecl::ExportDefaultExpr(expr)) => {
                record_expr(&expr.expr, None, &mut spans)
            }
            _ => {}
        }
    }
    spans
}
