//! Keep JS in charge of reachability (including abrupt completion and finally).
//! Instrument reached initialization sites in place, without moving declarations
//! across lexical scopes or exception handlers.
use super::*;

#[derive(Default)]
struct Shape {
    special: bool,
    invalid: bool,
    render: Option<Expr>,
}

impl Visit for Shape {
    fn visit_function(&mut self, _: &Function) {}
    fn visit_arrow_expr(&mut self, _: &ArrowExpr) {}
    fn visit_class(&mut self, _: &Class) {}
    fn visit_stmt(&mut self, stmt: &Stmt) {
        self.special |= matches!(
            stmt,
            Stmt::For(_)
                | Stmt::ForIn(_)
                | Stmt::ForOf(_)
                | Stmt::While(_)
                | Stmt::DoWhile(_)
                | Stmt::Switch(_)
                | Stmt::Try(_)
        );
        stmt.visit_children_with(self);
    }
    fn visit_return_stmt(&mut self, stmt: &ReturnStmt) {
        if let Some(expr) = &stmt.arg {
            self.invalid |= !render_expr_is_safe(expr);
            if self.render.is_none() || contains_jsx(expr) {
                self.render = Some(*expr.clone());
            }
        }
    }
}

pub(super) fn representative(block: &BlockStmt, allow_if: bool) -> Option<Expr> {
    let mut shape = Shape::default();
    block.visit_with(&mut shape);
    let needs_structured_branch = shape.special
        || block.stmts.iter().any(|stmt| {
            matches!(stmt, Stmt::Block(_) | Stmt::Labeled(_))
                || allow_if && matches!(stmt, Stmt::If(_))
        });
    if needs_structured_branch && !shape.invalid { shape.render } else { None }
}

pub(super) struct SetupBindings {
    direct: HashSet<Id>,
    effects: HashSet<Id>,
}

// Local setup procedures are recognizable when they synchronously register a
// cleanup. Only calls used as statements are cached: a helper's return value
// may be a live derivation. Callback bodies execute under their own owner.
#[derive(Default)]
struct DirectCalls(HashSet<Id>);
impl Visit for DirectCalls {
    fn visit_function(&mut self, _: &Function) {}
    fn visit_arrow_expr(&mut self, _: &ArrowExpr) {}
    fn visit_class(&mut self, _: &Class) {}
    fn visit_call_expr(&mut self, call: &CallExpr) {
        if let Callee::Expr(callee) = &call.callee
            && let Expr::Ident(id) = crate::utils::unwrap_expr(callee)
        {
            self.0.insert(id.to_id());
        }
        call.visit_children_with(self);
    }
}

#[derive(Default)]
struct Procedures(Vec<(Id, DirectCalls)>);
impl Visit for Procedures {
    fn visit_fn_decl(&mut self, decl: &FnDecl) {
        let mut calls = DirectCalls::default();
        decl.function.body.visit_with(&mut calls);
        self.0.push((decl.ident.to_id(), calls));
        decl.visit_children_with(self);
    }
    fn visit_var_declarator(&mut self, decl: &VarDeclarator) {
        if let Pat::Ident(binding) = &decl.name {
            let mut calls = DirectCalls::default();
            match decl.init.as_deref() {
                Some(Expr::Arrow(arrow)) => arrow.body.visit_with(&mut calls),
                Some(Expr::Fn(func)) => func.function.body.visit_with(&mut calls),
                _ => {}
            }
            if !calls.0.is_empty() {
                self.0.push((binding.id.to_id(), calls));
            }
        }
        decl.visit_children_with(self);
    }
}

pub(super) fn imports(module: &Module) -> SetupBindings {
    let mut effects = HashSet::new();
    let mut result = HashSet::new();
    for item in &module.body {
        let ModuleItem::ModuleDecl(ModuleDecl::Import(import)) = item else { continue };
        let module = import.src.value.to_string_lossy();
        if !["@rue-js/rue", "@rue-js/runtime"]
            .iter()
            .any(|root| module == *root || module.starts_with(&format!("{root}/internal")))
        {
            continue;
        }
        for specifier in &import.specifiers {
            let ImportSpecifier::Named(named) = specifier else { continue };
            let name = named
                .imported
                .as_ref()
                .map(ModuleExportName::atom)
                .unwrap_or_else(|| std::borrow::Cow::Borrowed(&named.local.sym));
            let name: &str = name.as_ref().as_ref();
            if matches!(name, "onScopeDispose" | "onCleanup" | "onOwnerCleanup") {
                effects.insert(named.local.to_id());
            }
            if matches!(
                name,
                "ref"
                    | "signal"
                    | "shallowRef"
                    | "reactive"
                    | "shallowReactive"
                    | "watch"
                    | "watchEffect"
                    | "effect"
                    | "onScopeDispose"
                    | "onCleanup"
                    | "onOwnerCleanup"
            ) {
                result.insert(named.local.to_id());
            }
        }
    }
    if !effects.is_empty() {
        let mut procedures = Procedures::default();
        module.visit_with(&mut procedures);
        loop {
            let before = effects.len();
            for (id, calls) in &procedures.0 {
                if !effects.is_disjoint(&calls.0) {
                    effects.insert(id.clone());
                }
            }
            if effects.len() == before {
                break;
            }
        }
    }
    SetupBindings { direct: result, effects }
}

pub(super) struct Sites<'a> {
    pub setup: Ident,
    pub count: usize,
    pub imports: &'a SetupBindings,
    pub used: &'a mut HashSet<String>,
    pub path: Option<Ident>,
}

impl Sites<'_> {
    fn wrap(&mut self, expr: &mut Expr) {
        let factory = Expr::Arrow(ArrowExpr {
            body: Box::new(BlockStmtOrExpr::Expr(Box::new(std::mem::replace(
                expr,
                Expr::Invalid(Invalid { span: DUMMY_SP }),
            )))),
            ..Default::default()
        });
        let key = self.key();
        *expr = crate::emit::call_ident(self.setup.sym.as_ref(), vec![key, factory]);
    }

    // The loop test and update are separate execution sites. Count evaluations
    // even when short-circuiting skips a setup inside the expression.
    fn repeated_expr(&mut self, expr: &mut Expr) {
        let index = unique_ident("_$rueIteration", self.used);
        let outer = self.path.replace(index.clone());
        let before = self.count;
        expr.visit_mut_with(self);
        self.path = outer;
        if before == self.count {
            return;
        }
        let key = self.key();
        let position = crate::emit::call_member(self.setup.clone(), "iteration", vec![key]);
        let body = std::mem::replace(expr, Expr::Invalid(Invalid { span: DUMMY_SP }));
        let evaluate = Expr::Arrow(ArrowExpr {
            params: vec![Pat::Ident(index.into())],
            body: Box::new(BlockStmtOrExpr::Expr(Box::new(body))),
            ..Default::default()
        });
        *expr = Expr::Call(CallExpr {
            callee: Callee::Expr(Box::new(Expr::Paren(ParenExpr {
                span: DUMMY_SP,
                expr: Box::new(evaluate),
            }))),
            args: vec![ExprOrSpread::from(Box::new(position))],
            ..Default::default()
        });
    }
    fn key(&mut self) -> Expr {
        self.count += 1;
        let suffix = crate::emit::string_expr(&format!(":{}", self.count));
        match &self.path {
            None => suffix,
            Some(path) => Expr::Bin(BinExpr {
                span: DUMMY_SP,
                op: BinaryOp::Add,
                left: Box::new(Expr::Ident(path.clone())),
                right: Box::new(suffix),
            }),
        }
    }
}

impl VisitMut for Sites<'_> {
    fn visit_mut_function(&mut self, _: &mut Function) {}
    fn visit_mut_arrow_expr(&mut self, _: &mut ArrowExpr) {}
    fn visit_mut_class(&mut self, _: &mut Class) {}
    fn visit_mut_jsx_element(&mut self, _: &mut JSXElement) {}
    fn visit_mut_jsx_fragment(&mut self, _: &mut JSXFragment) {}
    fn visit_mut_stmt(&mut self, stmt: &mut Stmt) {
        if let Stmt::Expr(statement) = stmt
            && let Expr::Call(call) = statement.expr.as_ref()
            && let Callee::Expr(callee) = &call.callee
            && let Expr::Ident(id) = callee.as_ref()
            && self.imports.effects.contains(&id.to_id())
        {
            self.wrap(&mut statement.expr);
            return;
        }
        let body = match stmt {
            Stmt::For(s) => {
                s.init.visit_mut_with(self);
                if let Some(test) = &mut s.test {
                    self.repeated_expr(test);
                }
                if let Some(update) = &mut s.update {
                    self.repeated_expr(update);
                }
                &mut s.body
            }
            Stmt::ForOf(s) => {
                s.right.visit_mut_with(self);
                &mut s.body
            }
            Stmt::ForIn(s) => {
                s.right.visit_mut_with(self);
                &mut s.body
            }
            Stmt::While(s) => {
                self.repeated_expr(&mut s.test);
                &mut s.body
            }
            Stmt::DoWhile(s) => {
                self.repeated_expr(&mut s.test);
                &mut s.body
            }
            _ => {
                stmt.visit_mut_children_with(self);
                return;
            }
        };
        let row = unique_ident("_$rueIteration", self.used);
        let previous = self.path.replace(row.clone());
        let before = self.count;
        body.visit_mut_with(self);
        self.path = previous;
        if before != self.count {
            let key = self.key();
            let enter = crate::emit::call_member(self.setup.clone(), "iteration", vec![key]);
            let original =
                std::mem::replace(body.as_mut(), Stmt::Empty(EmptyStmt { span: DUMMY_SP }));
            **body = Stmt::Block(BlockStmt {
                stmts: vec![crate::emit::const_decl(row, enter), original],
                ..Default::default()
            });
        }
    }
    fn visit_mut_expr(&mut self, expr: &mut Expr) {
        if let Expr::Call(call) = expr
            && let Callee::Expr(callee) = &call.callee
            && let Expr::Ident(id) = callee.as_ref()
            && self.imports.direct.contains(&id.to_id())
        {
            self.wrap(expr);
        } else {
            expr.visit_mut_children_with(self);
        }
    }
}
