//! Close component props reads over explicit key and snapshot operations after JSX lowering.
use crate::reactive_provenance::{self as provenance, ReactiveKind};
use std::collections::{HashMap, HashSet};
use swc_core::common::{DUMMY_SP, Span};
use swc_core::ecma::ast::*;
use swc_core::ecma::visit::{Visit, VisitMut, VisitMutWith, VisitWith};

#[derive(Default)]
struct Components {
    spans: Vec<Span>,
}
impl Visit for Components {
    fn visit_fn_decl(&mut self, decl: &FnDecl) {
        if decl.function.body.as_ref().is_some_and(crate::pre::has_component_render_return_in_block)
        {
            self.spans.push(decl.function.span);
        }
        decl.visit_children_with(self);
    }
    fn visit_export_default_decl(&mut self, decl: &ExportDefaultDecl) {
        if let DefaultDecl::Fn(function) = &decl.decl
            && function
                .function
                .body
                .as_ref()
                .is_some_and(crate::pre::has_component_render_return_in_block)
        {
            self.spans.push(function.function.span);
        }
        decl.visit_children_with(self);
    }
    fn visit_export_default_expr(&mut self, decl: &ExportDefaultExpr) {
        if let Expr::Arrow(arrow) = decl.expr.as_ref()
            && crate::pre::is_untyped_arrow_component_decl(&VarDeclarator {
                span: decl.span,
                name: Pat::Invalid(Invalid { span: decl.span }),
                init: Some(decl.expr.clone()),
                definite: false,
            })
        {
            self.spans.push(arrow.span);
        }
        if let Expr::Fn(function) = decl.expr.as_ref()
            && function
                .function
                .body
                .as_ref()
                .is_some_and(crate::pre::has_component_render_return_in_block)
        {
            self.spans.push(function.function.span);
        }
        decl.visit_children_with(self);
    }
    fn visit_var_declarator(&mut self, decl: &VarDeclarator) {
        if (crate::pre::is_fc_pat(&decl.name) || crate::pre::is_untyped_arrow_component_decl(decl))
            && let Some(Expr::Arrow(arrow)) = decl.init.as_deref()
        {
            self.spans.push(arrow.span);
        }
        decl.visit_children_with(self);
    }
}
pub(crate) fn components(program: &Program) -> Vec<Span> {
    let mut collector = Components::default();
    program.visit_with(&mut collector);
    collector.spans
}

pub(crate) fn lower(module: &mut Module, components: Vec<Span>) {
    let emit_names = module
        .body
        .iter()
        .filter_map(|item| match item {
            ModuleItem::ModuleDecl(ModuleDecl::Import(import))
                if import.src.value.to_string_lossy().starts_with("@rue-js/") =>
            {
                Some(import)
            }
            _ => None,
        })
        .flat_map(|import| &import.specifiers)
        .filter_map(|specifier| match specifier {
            ImportSpecifier::Named(named)
                if match &named.imported {
                    Some(ModuleExportName::Ident(id)) => id.sym == "useEmit",
                    None => named.local.sym == "useEmit",
                    _ => false,
                } =>
            {
                Some(named.local.to_id())
            }
            _ => None,
        })
        .collect();
    module.visit_mut_with(&mut PropsReads {
        components,
        emit_names,
        imports_object: module.body.iter().any(|item| matches!(item,
            ModuleItem::ModuleDecl(ModuleDecl::Import(import)) if !import.type_only &&
            import.specifiers.iter().any(|spec| !spec.is_type_only() && spec.local().sym == "Object")
        )),
        scopes: Vec::new(),
        component_props: Vec::new(),
        snapshot_only: false,
    });
}
struct PropsReads {
    components: Vec<Span>,
    emit_names: HashSet<Id>,
    imports_object: bool,
    scopes: Vec<HashSet<String>>,
    component_props: Vec<Option<Ident>>,
    snapshot_only: bool,
}

struct BodyDestructureRewriter<'a> {
    props: Ident,
    bindings: &'a HashMap<String, (String, Option<Expr>)>,
    rest: &'a HashMap<String, Vec<String>>,
    shadowed: HashSet<String>,
    is_root_block: bool,
}

impl BodyDestructureRewriter<'_> {
    fn read(&self, name: &str) -> Option<Expr> {
        if let Some((key, default)) = self.bindings.get(name) {
            let read = crate::emit::call_ident(
                "_$compiledPropsGet",
                vec![
                    Expr::Ident(self.props.clone()),
                    Expr::Lit(Lit::Str(crate::emit::str_lit(key))),
                ],
            );
            return Some(if let Some(default) = default {
                crate::pre::with_default_expr(read, default.clone())
            } else {
                read
            });
        }
        if let Some(omitted_keys) = self.rest.get(name) {
            let keys = omitted_keys
                .iter()
                .map(|key| {
                    Some(ExprOrSpread {
                        spread: None,
                        expr: Box::new(Expr::Lit(Lit::Str(crate::emit::str_lit(key)))),
                    })
                })
                .collect();
            return Some(crate::emit::call_ident(
                "_$compiledOmitProps",
                vec![
                    Expr::Ident(self.props.clone()),
                    Expr::Array(ArrayLit { span: DUMMY_SP, elems: keys }),
                ],
            ));
        }
        None
    }
}

impl VisitMut for BodyDestructureRewriter<'_> {
    fn visit_mut_block_stmt(&mut self, block: &mut BlockStmt) {
        if self.is_root_block {
            self.is_root_block = false;
            block.visit_mut_children_with(self);
            self.is_root_block = true;
            return;
        }
        let previous = self.shadowed.clone();
        collect_stmt_decl_names(block.stmts.iter(), &mut self.shadowed);
        block.visit_mut_children_with(self);
        self.shadowed = previous;
    }

    fn visit_mut_fn_expr(&mut self, fn_expr: &mut FnExpr) {
        let previous = self.shadowed.clone();
        if let Some(ident) = &fn_expr.ident {
            self.shadowed.insert(ident.sym.to_string());
        }
        fn_expr.function.visit_mut_with(self);
        self.shadowed = previous;
    }

    fn visit_mut_function(&mut self, function: &mut Function) {
        let previous = self.shadowed.clone();
        for parameter in &function.params {
            collect_pat_names(&parameter.pat, &mut self.shadowed);
        }
        function.visit_mut_children_with(self);
        self.shadowed = previous;
    }

    fn visit_mut_arrow_expr(&mut self, arrow: &mut ArrowExpr) {
        let previous = self.shadowed.clone();
        for parameter in &arrow.params {
            collect_pat_names(parameter, &mut self.shadowed);
        }
        arrow.visit_mut_children_with(self);
        self.shadowed = previous;
    }

    fn visit_mut_setter_prop(&mut self, setter: &mut SetterProp) {
        let previous = self.shadowed.clone();
        collect_pat_names(setter.param.as_ref(), &mut self.shadowed);
        setter.visit_mut_children_with(self);
        self.shadowed = previous;
    }

    fn visit_mut_constructor(&mut self, constructor: &mut Constructor) {
        let previous = self.shadowed.clone();
        collect_constructor_param_names(&constructor.params, &mut self.shadowed);
        constructor.visit_mut_children_with(self);
        self.shadowed = previous;
    }

    fn visit_mut_for_stmt(&mut self, stmt: &mut ForStmt) {
        let previous = self.shadowed.clone();
        if let Some(VarDeclOrExpr::VarDecl(var)) = &stmt.init {
            for declarator in &var.decls {
                collect_pat_names(&declarator.name, &mut self.shadowed);
            }
        }
        stmt.visit_mut_children_with(self);
        self.shadowed = previous;
    }

    fn visit_mut_for_of_stmt(&mut self, stmt: &mut ForOfStmt) {
        stmt.right.visit_mut_with(self);
        let previous = self.shadowed.clone();
        if let ForHead::VarDecl(var) = &stmt.left {
            for declarator in &var.decls {
                collect_pat_names(&declarator.name, &mut self.shadowed);
            }
        }
        stmt.left.visit_mut_with(self);
        stmt.body.visit_mut_with(self);
        self.shadowed = previous;
    }

    fn visit_mut_for_in_stmt(&mut self, stmt: &mut ForInStmt) {
        stmt.right.visit_mut_with(self);
        let previous = self.shadowed.clone();
        if let ForHead::VarDecl(var) = &stmt.left {
            for declarator in &var.decls {
                collect_pat_names(&declarator.name, &mut self.shadowed);
            }
        }
        stmt.left.visit_mut_with(self);
        stmt.body.visit_mut_with(self);
        self.shadowed = previous;
    }

    fn visit_mut_catch_clause(&mut self, clause: &mut CatchClause) {
        let previous = self.shadowed.clone();
        if let Some(param) = &clause.param {
            collect_pat_names(param, &mut self.shadowed);
        }
        clause.visit_mut_children_with(self);
        self.shadowed = previous;
    }

    fn visit_mut_switch_stmt(&mut self, stmt: &mut SwitchStmt) {
        stmt.discriminant.visit_mut_with(self);
        let previous = self.shadowed.clone();
        collect_stmt_decl_names(stmt.cases.iter().flat_map(|c| c.cons.iter()), &mut self.shadowed);
        stmt.cases.visit_mut_with(self);
        self.shadowed = previous;
    }

    fn visit_mut_expr(&mut self, expr: &mut Expr) {
        if let Expr::Ident(id) = expr
            && !self.shadowed.contains(id.sym.as_ref())
            && let Some(read) = self.read(id.sym.as_ref())
        {
            *expr = read;
            return;
        }
        expr.visit_mut_children_with(self);
    }

    fn visit_mut_prop(&mut self, prop: &mut Prop) {
        if let Prop::Shorthand(id) = prop
            && !self.shadowed.contains(id.sym.as_ref())
            && let Some(read) = self.read(id.sym.as_ref())
        {
            *prop = Prop::KeyValue(KeyValueProp {
                key: PropName::Ident(id.clone().into()),
                value: Box::new(read),
            });
            return;
        }
        prop.visit_mut_children_with(self);
    }
}

fn collect_array_pat_names(array: &ArrayPat, names: &mut HashSet<String>) {
    for pat in array.elems.iter().flatten() {
        collect_pat_names(pat, names);
    }
}

fn collect_object_pat_names(object: &ObjectPat, names: &mut HashSet<String>) {
    for prop in &object.props {
        match prop {
            ObjectPatProp::Assign(assign) => {
                names.insert(assign.key.sym.to_string());
            }
            ObjectPatProp::KeyValue(prop) => collect_pat_names(prop.value.as_ref(), names),
            ObjectPatProp::Rest(rest) => collect_pat_names(rest.arg.as_ref(), names),
        }
    }
}

fn collect_pat_names(pat: &Pat, names: &mut HashSet<String>) {
    match pat {
        Pat::Ident(binding) => {
            names.insert(binding.id.sym.to_string());
        }
        Pat::Assign(assign) => collect_pat_names(assign.left.as_ref(), names),
        Pat::Rest(rest) => collect_pat_names(rest.arg.as_ref(), names),
        Pat::Array(array) => collect_array_pat_names(array, names),
        Pat::Object(object) => collect_object_pat_names(object, names),
        _ => {}
    }
}

fn collect_stmt_decl_names<'a>(
    stmts: impl IntoIterator<Item = &'a Stmt>,
    names: &mut HashSet<String>,
) {
    for stmt in stmts {
        match stmt {
            Stmt::Decl(Decl::Var(var)) => {
                for declarator in &var.decls {
                    collect_pat_names(&declarator.name, names);
                }
            }
            Stmt::Decl(Decl::Fn(function)) => {
                names.insert(function.ident.sym.to_string());
            }
            Stmt::Decl(Decl::Class(class)) => {
                names.insert(class.ident.sym.to_string());
            }
            _ => {}
        }
    }
}

fn collect_constructor_param_names(params: &[ParamOrTsParamProp], names: &mut HashSet<String>) {
    for param in params {
        match param {
            ParamOrTsParamProp::Param(param) => collect_pat_names(&param.pat, names),
            ParamOrTsParamProp::TsParamProp(prop) => match &prop.param {
                TsParamPropParam::Ident(binding) => {
                    names.insert(binding.id.sym.to_string());
                }
                TsParamPropParam::Assign(assign) => collect_pat_names(assign.left.as_ref(), names),
            },
        }
    }
}

fn block_declares_name(block: &BlockStmt, target: &str) -> bool {
    let mut names = HashSet::new();
    collect_stmt_decl_names(block.stmts.iter(), &mut names);
    names.contains(target)
}

struct AssignedInBlockCollector {
    assigned: HashSet<String>,
    shadowed: HashSet<String>,
    is_root_block: bool,
}

impl AssignedInBlockCollector {
    fn record_if_unshadowed(&mut self, name: &str) {
        if !self.shadowed.contains(name) {
            self.assigned.insert(name.to_string());
        }
    }

    fn record_pat_if_unshadowed(&mut self, pat: &Pat) {
        let mut names = HashSet::new();
        collect_pat_names(pat, &mut names);
        for name in names {
            if !self.shadowed.contains(&name) {
                self.assigned.insert(name);
            }
        }
    }
}

impl Visit for AssignedInBlockCollector {
    fn visit_block_stmt(&mut self, block: &BlockStmt) {
        if self.is_root_block {
            self.is_root_block = false;
            block.visit_children_with(self);
            self.is_root_block = true;
            return;
        }
        let previous = self.shadowed.clone();
        collect_stmt_decl_names(block.stmts.iter(), &mut self.shadowed);
        block.visit_children_with(self);
        self.shadowed = previous;
    }

    fn visit_fn_expr(&mut self, fn_expr: &FnExpr) {
        let previous = self.shadowed.clone();
        if let Some(ident) = &fn_expr.ident {
            self.shadowed.insert(ident.sym.to_string());
        }
        fn_expr.function.visit_with(self);
        self.shadowed = previous;
    }

    fn visit_function(&mut self, function: &Function) {
        let previous = self.shadowed.clone();
        for parameter in &function.params {
            collect_pat_names(&parameter.pat, &mut self.shadowed);
        }
        function.visit_children_with(self);
        self.shadowed = previous;
    }

    fn visit_arrow_expr(&mut self, arrow: &ArrowExpr) {
        let previous = self.shadowed.clone();
        for parameter in &arrow.params {
            collect_pat_names(parameter, &mut self.shadowed);
        }
        arrow.visit_children_with(self);
        self.shadowed = previous;
    }

    fn visit_setter_prop(&mut self, setter: &SetterProp) {
        let previous = self.shadowed.clone();
        collect_pat_names(setter.param.as_ref(), &mut self.shadowed);
        setter.visit_children_with(self);
        self.shadowed = previous;
    }

    fn visit_constructor(&mut self, constructor: &Constructor) {
        let previous = self.shadowed.clone();
        collect_constructor_param_names(&constructor.params, &mut self.shadowed);
        constructor.visit_children_with(self);
        self.shadowed = previous;
    }

    fn visit_for_stmt(&mut self, stmt: &ForStmt) {
        let previous = self.shadowed.clone();
        if let Some(VarDeclOrExpr::VarDecl(var)) = &stmt.init {
            for declarator in &var.decls {
                collect_pat_names(&declarator.name, &mut self.shadowed);
            }
        }
        stmt.visit_children_with(self);
        self.shadowed = previous;
    }

    fn visit_for_of_stmt(&mut self, stmt: &ForOfStmt) {
        stmt.right.visit_with(self);
        let previous = self.shadowed.clone();
        match &stmt.left {
            ForHead::VarDecl(var) => {
                for declarator in &var.decls {
                    collect_pat_names(&declarator.name, &mut self.shadowed);
                }
            }
            ForHead::UsingDecl(using_decl) => {
                for declarator in &using_decl.decls {
                    collect_pat_names(&declarator.name, &mut self.shadowed);
                }
            }
            ForHead::Pat(pat) => self.record_pat_if_unshadowed(pat.as_ref()),
        }
        stmt.left.visit_with(self);
        stmt.body.visit_with(self);
        self.shadowed = previous;
    }

    fn visit_for_in_stmt(&mut self, stmt: &ForInStmt) {
        stmt.right.visit_with(self);
        let previous = self.shadowed.clone();
        match &stmt.left {
            ForHead::VarDecl(var) => {
                for declarator in &var.decls {
                    collect_pat_names(&declarator.name, &mut self.shadowed);
                }
            }
            ForHead::UsingDecl(using_decl) => {
                for declarator in &using_decl.decls {
                    collect_pat_names(&declarator.name, &mut self.shadowed);
                }
            }
            ForHead::Pat(pat) => self.record_pat_if_unshadowed(pat.as_ref()),
        }
        stmt.left.visit_with(self);
        stmt.body.visit_with(self);
        self.shadowed = previous;
    }

    fn visit_catch_clause(&mut self, clause: &CatchClause) {
        let previous = self.shadowed.clone();
        if let Some(param) = &clause.param {
            collect_pat_names(param, &mut self.shadowed);
        }
        clause.visit_children_with(self);
        self.shadowed = previous;
    }

    fn visit_switch_stmt(&mut self, stmt: &SwitchStmt) {
        stmt.discriminant.visit_with(self);
        let previous = self.shadowed.clone();
        collect_stmt_decl_names(stmt.cases.iter().flat_map(|c| c.cons.iter()), &mut self.shadowed);
        stmt.cases.visit_with(self);
        self.shadowed = previous;
    }

    fn visit_assign_expr(&mut self, assign: &AssignExpr) {
        match &assign.left {
            AssignTarget::Simple(SimpleAssignTarget::Ident(ident)) => {
                self.record_if_unshadowed(ident.id.sym.as_ref());
            }
            AssignTarget::Pat(AssignTargetPat::Array(array)) => {
                let mut names = HashSet::new();
                collect_array_pat_names(array, &mut names);
                for name in names {
                    self.record_if_unshadowed(&name);
                }
            }
            AssignTarget::Pat(AssignTargetPat::Object(object)) => {
                let mut names = HashSet::new();
                collect_object_pat_names(object, &mut names);
                for name in names {
                    self.record_if_unshadowed(&name);
                }
            }
            _ => {}
        }
        assign.visit_children_with(self);
    }

    fn visit_update_expr(&mut self, update: &UpdateExpr) {
        if let Expr::Ident(ident) = crate::utils::unwrap_expr(update.arg.as_ref()) {
            self.record_if_unshadowed(ident.sym.as_ref());
        }
        update.visit_children_with(self);
    }
}

fn collect_assigned_names_in_block(block: &BlockStmt) -> HashSet<String> {
    let mut collector = AssignedInBlockCollector {
        assigned: HashSet::new(),
        shadowed: HashSet::new(),
        is_root_block: true,
    };
    block.visit_with(&mut collector);
    collector.assigned
}

pub(crate) fn lower_body_props_destructure(body: &mut BlockStmt, props: &Ident) {
    if block_declares_name(body, props.sym.as_ref()) {
        return;
    }
    let assigned = collect_assigned_names_in_block(body);
    let empty_rest = HashMap::new();
    let resolve_default =
        |mut value: Option<Expr>, bindings: &HashMap<String, (String, Option<Expr>)>| {
            if let Some(expr) = &mut value {
                expr.visit_mut_with(&mut BodyDestructureRewriter {
                    props: props.clone(),
                    bindings,
                    rest: &empty_rest,
                    shadowed: HashSet::new(),
                    is_root_block: false,
                });
            }
            value
        };
    let mut bindings = HashMap::new();
    let mut rest = HashMap::new();
    let mut removed = false;
    for stmt in &mut body.stmts {
        let Stmt::Decl(Decl::Var(var)) = stmt else { continue };
        if var.kind != VarDeclKind::Const {
            continue;
        }
        var.decls.retain(|decl| {
            let Pat::Object(object) = &decl.name else { return true };
            let Some(init) = decl.init.as_deref() else { return true };
            let reads_props = matches!(crate::utils::unwrap_expr(init), Expr::Ident(id) if id.sym == props.sym)
                || matches!(crate::utils::unwrap_expr(init), Expr::Call(CallExpr {
                    callee: Callee::Expr(callee), args, ..
                }) if matches!(crate::utils::unwrap_expr(callee), Expr::Ident(id)
                    if id.sym == *"_$compiledPropsSnapshot")
                    && matches!(args.as_slice(), [arg]
                        if matches!(crate::utils::unwrap_expr(arg.expr.as_ref()), Expr::Ident(id)
                            if id.sym == props.sym)));
            if !reads_props {
                return true;
            }
            let mut keys = Vec::new();
            let mut decl_bindings = Vec::new();
            let mut decl_rest = None;
            let mut resolved_bindings = bindings.clone();
            for prop in &object.props {
                match prop {
                    ObjectPatProp::Assign(assign) => {
                        let key = assign.key.sym.to_string();
                        if assigned.contains(&key) {
                            return true;
                        }
                        keys.push(key.clone());
                        let entry = (
                            key.clone(),
                            resolve_default(assign.value.as_deref().cloned(), &resolved_bindings),
                        );
                        resolved_bindings.insert(key.clone(), entry.clone());
                        decl_bindings.push((key, entry));
                    }
                    ObjectPatProp::KeyValue(prop) => {
                        let key = match &prop.key {
                            PropName::Ident(id) => id.sym.to_string(),
                            PropName::Str(s) => s.value.to_string_lossy().into_owned(),
                            _ => return true,
                        };
                        let (name, default) = match prop.value.as_ref() {
                            Pat::Ident(id) => (id.id.sym.to_string(), None),
                            Pat::Assign(assign) => match assign.left.as_ref() {
                                Pat::Ident(id) => {
                                    (id.id.sym.to_string(), Some(assign.right.as_ref().clone()))
                                }
                                _ => return true,
                            },
                            _ => return true,
                        };
                        if assigned.contains(&name) {
                            return true;
                        }
                        keys.push(key.clone());
                        let entry = (key, resolve_default(default, &resolved_bindings));
                        resolved_bindings.insert(name.clone(), entry.clone());
                        decl_bindings.push((name, entry));
                    }
                    ObjectPatProp::Rest(prop) => {
                        let Pat::Ident(id) = prop.arg.as_ref() else {
                            return true;
                        };
                        let rest_name = id.id.sym.to_string();
                        if assigned.contains(&rest_name) {
                            return true;
                        }
                        decl_rest = Some((rest_name, keys.clone()));
                    }
                }
            }
            for (name, entry) in decl_bindings {
                bindings.insert(name, entry);
            }
            if let Some((rest_name, omitted_keys)) = decl_rest {
                rest.insert(rest_name, omitted_keys);
            }
            removed = true;
            false
        });
    }
    body.stmts.retain(|stmt| !matches!(stmt, Stmt::Decl(Decl::Var(var)) if var.decls.is_empty()));
    if removed {
        body.visit_mut_with(&mut BodyDestructureRewriter {
            props: props.clone(),
            bindings: &bindings,
            rest: &rest,
            shadowed: HashSet::new(),
            is_root_block: true,
        });
    }
}
impl PropsReads {
    fn active_component_props(&self) -> Option<&Ident> {
        self.component_props.last().and_then(Option::as_ref)
    }

    fn pat_shadows_active_props<'a>(&self, pats: impl IntoIterator<Item = &'a Pat>) -> bool {
        let Some(active) = self.active_component_props() else {
            return false;
        };
        let mut names = HashSet::new();
        for pat in pats {
            collect_pat_names(pat, &mut names);
        }
        names.contains(active.sym.as_ref())
    }

    fn is_props(&self, expr: &Expr) -> bool {
        matches!(crate::utils::unwrap_expr(expr), Expr::Ident(id)
            if matches!(provenance::reactive_kind(&self.scopes, id.sym.as_ref()), Some(ReactiveKind::PropsValue | ReactiveKind::SlotsValue)))
    }
    fn parameters<'a>(&mut self, span: Span, params: impl Iterator<Item = &'a Pat>) {
        self.scopes.push(if self.components.contains(&span) {
            provenance::collect_component_parameter_scope(params)
        } else {
            provenance::collect_parameter_scope(params)
        });
    }
}
impl VisitMut for PropsReads {
    fn visit_mut_var_declarator(&mut self, decl: &mut VarDeclarator) {
        // A direct alias keeps the controller identity. Snapshot only actual spread/rest.
        if matches!(&decl.name, Pat::Ident(_))
            && decl.init.as_deref().is_some_and(|expr| self.is_props(expr))
        {
            return;
        }
        decl.visit_mut_children_with(self);
    }

    fn visit_mut_module(&mut self, module: &mut Module) {
        self.scopes.push(provenance::collect_module_scope(module, &[]));
        module.visit_mut_children_with(self);
        self.scopes.pop();
    }
    fn visit_mut_catch_clause(&mut self, clause: &mut CatchClause) {
        let shadows_props = self.pat_shadows_active_props(clause.param.iter());
        if shadows_props {
            self.component_props.push(None);
        }
        self.scopes.push(provenance::collect_parameter_scope(clause.param.iter()));
        clause.visit_mut_children_with(self);
        self.scopes.pop();
        if shadows_props {
            self.component_props.pop();
        }
    }
    fn visit_mut_for_of_stmt(&mut self, stmt: &mut ForOfStmt) {
        stmt.right.visit_mut_with(self);
        let patterns = match &stmt.left {
            ForHead::VarDecl(var) => var.decls.iter().map(|d| &d.name).collect::<Vec<_>>(),
            ForHead::UsingDecl(using_decl) => {
                using_decl.decls.iter().map(|d| &d.name).collect::<Vec<_>>()
            }
            _ => vec![],
        };
        let shadows_props = self.pat_shadows_active_props(patterns.iter().copied());
        if shadows_props {
            self.component_props.push(None);
        }
        self.scopes.push(provenance::collect_parameter_scope(patterns));
        stmt.left.visit_mut_with(self);
        stmt.body.visit_mut_with(self);
        self.scopes.pop();
        if shadows_props {
            self.component_props.pop();
        }
    }
    fn visit_mut_for_in_stmt(&mut self, stmt: &mut ForInStmt) {
        stmt.right.visit_mut_with(self);
        let patterns = match &stmt.left {
            ForHead::VarDecl(var) => var.decls.iter().map(|d| &d.name).collect::<Vec<_>>(),
            ForHead::UsingDecl(using_decl) => {
                using_decl.decls.iter().map(|d| &d.name).collect::<Vec<_>>()
            }
            _ => vec![],
        };
        let shadows_props = self.pat_shadows_active_props(patterns.iter().copied());
        if shadows_props {
            self.component_props.push(None);
        }
        self.scopes.push(provenance::collect_parameter_scope(patterns));
        stmt.left.visit_mut_with(self);
        stmt.body.visit_mut_with(self);
        self.scopes.pop();
        if shadows_props {
            self.component_props.pop();
        }
    }
    fn visit_mut_for_stmt(&mut self, stmt: &mut ForStmt) {
        let patterns = match &stmt.init {
            Some(VarDeclOrExpr::VarDecl(var)) => {
                var.decls.iter().map(|d| &d.name).collect::<Vec<_>>()
            }
            _ => vec![],
        };
        let shadows_props = self.pat_shadows_active_props(patterns.iter().copied());
        if shadows_props {
            self.component_props.push(None);
        }
        self.scopes.push(provenance::collect_parameter_scope(patterns));
        stmt.visit_mut_children_with(self);
        self.scopes.pop();
        if shadows_props {
            self.component_props.pop();
        }
    }
    fn visit_mut_fn_expr(&mut self, fn_expr: &mut FnExpr) {
        let Some(ident) = fn_expr.ident.clone() else {
            fn_expr.function.visit_mut_with(self);
            return;
        };
        let shadows_props =
            self.active_component_props().is_some_and(|active| active.sym == ident.sym);
        if shadows_props {
            self.component_props.push(None);
        }
        let binding_pat = Pat::Ident(BindingIdent { id: ident, type_ann: None });
        self.scopes.push(provenance::collect_parameter_scope(std::iter::once(&binding_pat)));
        fn_expr.function.visit_mut_with(self);
        self.scopes.pop();
        if shadows_props {
            self.component_props.pop();
        }
    }
    fn visit_mut_setter_prop(&mut self, setter: &mut SetterProp) {
        let shadows_props = self.pat_shadows_active_props(std::iter::once(setter.param.as_ref()));
        if shadows_props {
            self.component_props.push(None);
        }
        self.scopes
            .push(provenance::collect_parameter_scope(std::iter::once(setter.param.as_ref())));
        setter.visit_mut_children_with(self);
        self.scopes.pop();
        if shadows_props {
            self.component_props.pop();
        }
    }
    fn visit_mut_constructor(&mut self, constructor: &mut Constructor) {
        let mut names = HashSet::new();
        collect_constructor_param_names(&constructor.params, &mut names);
        let shadows_props =
            self.active_component_props().is_some_and(|active| names.contains(active.sym.as_ref()));
        if shadows_props {
            self.component_props.push(None);
        }
        let pats: Vec<Pat> = names
            .into_iter()
            .map(|name| Pat::Ident(BindingIdent { id: crate::emit::ident(&name), type_ann: None }))
            .collect();
        self.scopes.push(provenance::collect_parameter_scope(pats.iter()));
        constructor.visit_mut_children_with(self);
        self.scopes.pop();
        if shadows_props {
            self.component_props.pop();
        }
    }
    fn visit_mut_switch_stmt(&mut self, stmt: &mut SwitchStmt) {
        stmt.discriminant.visit_mut_with(self);
        let mut decl_names = HashSet::new();
        collect_stmt_decl_names(stmt.cases.iter().flat_map(|c| c.cons.iter()), &mut decl_names);
        let shadows_props = self
            .active_component_props()
            .is_some_and(|active| decl_names.contains(active.sym.as_ref()));
        if shadows_props {
            self.component_props.push(None);
        }
        self.scopes.push(provenance::collect_stmt_scope(
            stmt.cases.iter().flat_map(|c| c.cons.iter()),
            &self.scopes,
        ));
        stmt.cases.visit_mut_with(self);
        self.scopes.pop();
        if shadows_props {
            self.component_props.pop();
        }
    }
    fn visit_mut_function(&mut self, function: &mut Function) {
        let is_component = self.components.contains(&function.span);
        let component_props = if is_component
            && let Some(Pat::Ident(props)) = function.params.first().map(|param| &param.pat)
        {
            Some(props.id.clone())
        } else {
            None
        };
        let pushed_component_props = if let Some(props) = &component_props {
            if let Some(body) = &mut function.body {
                lower_body_props_destructure(body, props);
            }
            self.component_props.push(Some(props.clone()));
            true
        } else if self.pat_shadows_active_props(function.params.iter().map(|p| &p.pat)) {
            self.component_props.push(None);
            true
        } else {
            false
        };
        self.parameters(function.span, function.params.iter().map(|p| &p.pat));
        function.visit_mut_children_with(self);
        if is_component {
            let mut used = std::collections::HashSet::new();
            struct Names<'a>(&'a mut std::collections::HashSet<String>);
            impl Visit for Names<'_> {
                fn visit_ident(&mut self, id: &Ident) {
                    self.0.insert(id.sym.to_string());
                }
            }
            function.visit_with(&mut Names(&mut used));
            while function.params.len() < 3 {
                let base = ["_$rueProps", "_$rueSlots", "_$rueOwner"][function.params.len()];
                let mut name = base.to_string();
                while used.contains(&name) {
                    name.push('_');
                }
                function.params.push(Param {
                    span: function.span,
                    decorators: vec![],
                    pat: Pat::Ident(BindingIdent { id: crate::emit::ident(&name), type_ann: None }),
                });
            }
        }
        self.scopes.pop();
        if pushed_component_props {
            self.component_props.pop();
        }
    }
    fn visit_mut_arrow_expr(&mut self, arrow: &mut ArrowExpr) {
        let is_component = self.components.contains(&arrow.span);
        let component_props = if is_component && let Some(Pat::Ident(props)) = arrow.params.first()
        {
            Some(props.id.clone())
        } else {
            None
        };
        let pushed_component_props = if let Some(props) = &component_props {
            if let BlockStmtOrExpr::BlockStmt(body) = arrow.body.as_mut() {
                lower_body_props_destructure(body, props);
            }
            self.component_props.push(Some(props.clone()));
            true
        } else if self.pat_shadows_active_props(arrow.params.iter()) {
            self.component_props.push(None);
            true
        } else {
            false
        };
        self.parameters(arrow.span, arrow.params.iter());
        arrow.visit_mut_children_with(self);
        if is_component {
            let mut used = std::collections::HashSet::new();
            struct Names<'a>(&'a mut std::collections::HashSet<String>);
            impl Visit for Names<'_> {
                fn visit_ident(&mut self, id: &Ident) {
                    self.0.insert(id.sym.to_string());
                }
            }
            arrow.visit_with(&mut Names(&mut used));
            while arrow.params.len() < 3 {
                let base = ["_$rueProps", "_$rueSlots", "_$rueOwner"][arrow.params.len()];
                let mut name = base.to_string();
                while used.contains(&name) {
                    name.push('_');
                }
                arrow.params.push(Pat::Ident(BindingIdent {
                    id: crate::emit::ident(&name),
                    type_ann: None,
                }));
            }
        }
        self.scopes.pop();
        if pushed_component_props {
            self.component_props.pop();
        }
    }
    fn visit_mut_block_stmt(&mut self, block: &mut BlockStmt) {
        let shadows_props = if let Some(props) = self.active_component_props().cloned() {
            if block_declares_name(block, props.sym.as_ref()) {
                self.component_props.push(None);
                true
            } else {
                lower_body_props_destructure(block, &props);
                false
            }
        } else {
            false
        };
        self.scopes.push(provenance::collect_stmt_scope(block.stmts.iter(), &self.scopes));
        block.visit_mut_children_with(self);
        self.scopes.pop();
        if shadows_props {
            self.component_props.pop();
        }
    }
    fn visit_mut_prop(&mut self, prop: &mut Prop) {
        if let Prop::Shorthand(id) = prop
            && self.is_props(&Expr::Ident(id.clone()))
        {
            *prop = Prop::KeyValue(KeyValueProp {
                key: PropName::Ident(id.clone().into()),
                value: Box::new(crate::emit::call_ident(
                    "_$compiledPropsSnapshot",
                    vec![Expr::Ident(id.clone())],
                )),
            });
            return;
        }
        prop.visit_mut_children_with(self);
    }
    fn visit_mut_expr(&mut self, expr: &mut Expr) {
        if let Expr::Call(call) = expr
            && matches!(&call.callee, Callee::Expr(callee) if matches!(callee.as_ref(), Expr::Ident(id) if self.emit_names.contains(&id.to_id())))
        {
            // Emit must retain the live controller, not a snapshot of callbacks.
            return;
        }

        if let Expr::Call(call) = expr
            && call.args.len() == 1
            && call.args[0].spread.is_none()
            && let Callee::Expr(callee) = &call.callee
            && let Expr::Member(member) = callee.as_ref()
            && matches!(member.obj.as_ref(), Expr::Ident(id) if id.sym == "Object")
            && matches!(&member.prop, MemberProp::Ident(id) if id.sym == "keys")
            && !self.imports_object
            && !provenance::has_binding(&self.scopes, "Object")
        {
            if !self.snapshot_only && self.is_props(&call.args[0].expr) {
                *expr = crate::emit::call_ident(
                    "_$compiledPropsKeys",
                    vec![*call.args[0].expr.clone()],
                );
                return;
            }
            if let Expr::Call(read) = call.args[0].expr.as_mut()
                && read.span == DUMMY_SP
                && matches!(&read.callee, Callee::Expr(callee) if matches!(callee.as_ref(), Expr::Ident(id) if id.sym == "_$compiledReadPath"))
                && read.args.len() == 2
            {
                read.args.push(ExprOrSpread {
                    spread: None,
                    expr: Box::new(Expr::Lit(Lit::Bool(Bool { span: DUMMY_SP, value: true }))),
                });
            }
        }

        if self.snapshot_only {
            if self.is_props(expr) {
                *expr = crate::emit::call_ident("_$compiledPropsSnapshot", vec![expr.clone()]);
            } else {
                expr.visit_mut_children_with(self);
            }
            return;
        }

        if let Expr::OptChain(chain) = expr
            && chain.optional
            && let OptChainBase::Member(member) = chain.base.as_ref()
            && self.is_props(&member.obj)
        {
            let mut read = Expr::Member(member.clone());
            read.visit_mut_with(self);
            *expr = Expr::Cond(CondExpr {
                span: chain.span,
                test: Box::new(Expr::Bin(BinExpr {
                    span: chain.span,
                    op: BinaryOp::EqEq,
                    left: member.obj.clone(),
                    right: Box::new(Expr::Lit(Lit::Null(Null { span: chain.span }))),
                })),
                cons: Box::new(Expr::Unary(UnaryExpr {
                    span: chain.span,
                    op: UnaryOp::Void,
                    arg: Box::new(Expr::Lit(Lit::Num(Number {
                        span: chain.span,
                        value: 0.0,
                        raw: None,
                    }))),
                })),
                alt: Box::new(read),
            });
            return;
        }

        if matches!(expr, Expr::OptChain(_)) {
            self.snapshot_only = true;
            expr.visit_mut_children_with(self);
            self.snapshot_only = false;
            return;
        }
        if let Expr::Call(call) = expr
            && let Callee::Expr(callee) = &call.callee
            && let Expr::Member(member) = callee.as_ref()
            && self.is_props(&member.obj)
        {
            let receiver = *member.obj.clone();
            let mut callee = *callee.clone();
            callee.visit_mut_with(self);
            call.args.visit_mut_with(self);
            let args = Expr::Array(ArrayLit {
                span: call.span,
                elems: call.args.iter().cloned().map(Some).collect(),
            });
            *expr = crate::emit::call_ident("_$compiledPropsCall", vec![callee, receiver, args]);
            return;
        }

        if let Expr::Member(member) = expr
            && self.is_props(&member.obj)
        {
            let mut key = match &member.prop {
                MemberProp::Ident(id) => Expr::Lit(Lit::Str(crate::emit::str_lit(id.sym.as_ref()))),
                MemberProp::Computed(key) => *key.expr.clone(),
                _ => {
                    return;
                }
            };
            key.visit_mut_with(self);
            *expr = crate::emit::call_ident("_$compiledPropsGet", vec![*member.obj.clone(), key]);
            return;
        }
        if let Expr::Bin(bin) = expr
            && bin.op == BinaryOp::In
            && self.is_props(&bin.right)
        {
            bin.left.visit_mut_with(self);
            *expr = crate::emit::call_ident(
                "_$compiledPropsHas",
                vec![*bin.right.clone(), *bin.left.clone()],
            );
            return;
        }
        if self.is_props(expr) {
            *expr = crate::emit::call_ident("_$compiledPropsSnapshot", vec![expr.clone()]);
            return;
        }
        expr.visit_mut_children_with(self);
    }
}
