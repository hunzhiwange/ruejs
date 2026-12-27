//! Static source-state reads. Descriptors are immutable module constants; signal-owned
//! cursors are resolved lazily by the runtime and shared by all bindings of a path.
use std::collections::{HashMap, HashSet};
use swc_core::common::DUMMY_SP;
use swc_core::ecma::ast::*;
use swc_core::ecma::visit::{Visit, VisitMut, VisitMutWith, VisitWith};

fn array(values: Vec<Expr>) -> Expr {
    Expr::Array(ArrayLit {
        span: DUMMY_SP,
        elems: values
            .into_iter()
            .map(|expr| Some(ExprOrSpread { spread: None, expr: Box::new(expr) }))
            .collect(),
    })
}

fn numeric_key(value: f64) -> Expr {
    // Canonicalize safe integer indices, leaving JS to stringify other numbers.
    if value == 0.0 {
        return crate::emit::string_expr("0");
    }
    if value.fract() == 0.0 && value.abs() <= 9_007_199_254_740_991.0 {
        crate::emit::string_expr(&value.to_string())
    } else {
        Expr::Lit(Lit::Num(Number { span: DUMMY_SP, value, raw: None }))
    }
}

pub(crate) fn literal_key(expr: &Expr) -> Option<Expr> {
    match crate::utils::unwrap_expr(expr) {
        Expr::Lit(Lit::Str(value)) => {
            Some(crate::emit::string_expr(&value.value.to_string_lossy()))
        }
        Expr::Lit(Lit::Num(value)) if value.value.is_finite() => Some(numeric_key(value.value)),
        Expr::Unary(unary) if unary.op == UnaryOp::Minus => {
            let Expr::Lit(Lit::Num(value)) = unary.arg.as_ref() else { return None };
            Some(numeric_key(-value.value))
        }
        _ => None,
    }
}

fn chain<'a>(
    expr: &'a Expr,
    keys: &mut Vec<Expr>,
    optional: &mut Vec<Expr>,
    constant_key: &impl Fn(&Ident) -> Option<Expr>,
) -> Option<&'a Ident> {
    let (member, short) = match expr {
        Expr::Ident(root) => return Some(root),
        Expr::Member(member) => (member, false),
        Expr::OptChain(opt) => match opt.base.as_ref() {
            OptChainBase::Member(member) => (member, opt.optional),
            _ => return None,
        },
        // Parentheses delimit an optional chain: (state?.user).name must still throw.
        _ => return None,
    };
    let root = chain(&member.obj, keys, optional, constant_key)?;
    let key = match &member.prop {
        MemberProp::Ident(key) => crate::emit::string_expr(key.sym.as_ref()),
        MemberProp::Computed(key) => match crate::utils::unwrap_expr(&key.expr) {
            Expr::Ident(id) => constant_key(id)?,
            expr => literal_key(expr)?,
        },
        _ => return None,
    };
    keys.push(key);
    optional.push(Expr::Lit(Lit::Bool(Bool { span: DUMMY_SP, value: short })));
    Some(root)
}

pub(crate) fn lower_read(
    expr: &Expr,
    descendants: bool,
    constant_key: impl Fn(&Ident) -> Option<Expr>,
    resolve: impl FnOnce(&str) -> Option<Ident>,
) -> Option<Expr> {
    let mut keys = Vec::new();
    let mut optional = Vec::new();
    let root = chain(crate::utils::unwrap_expr(expr), &mut keys, &mut optional, &constant_key)?;
    if keys.is_empty() && !descendants {
        return None;
    }
    let signal = resolve(root.sym.as_ref())?;
    let descriptor = crate::emit::call_ident("_$compiledPath", vec![array(keys), array(optional)]);
    let mut args = vec![Expr::Ident(signal), descriptor];
    if descendants {
        args.push(Expr::Lit(Lit::Bool(Bool { span: DUMMY_SP, value: true })));
    }
    Some(crate::emit::call_ident("_$compiledReadPath", args))
}

#[derive(Default)]
struct Names(HashSet<String>);
impl Visit for Names {
    fn visit_ident(&mut self, ident: &Ident) {
        self.0.insert(ident.sym.to_string());
    }
}
struct Hoist {
    names: HashSet<String>,
    paths: HashMap<String, Ident>,
    declarations: Vec<ModuleItem>,
}
impl VisitMut for Hoist {
    fn visit_mut_expr(&mut self, expr: &mut Expr) {
        if let Expr::Call(call) = expr
            && let Callee::Expr(callee) = &call.callee
            && matches!(callee.as_ref(), Expr::Ident(id) if id.sym == "_$compiledPath")
        {
            let key = format!("{:?}", call.args);
            let ident = self
                .paths
                .entry(key)
                .or_insert_with(|| {
                    let mut index = self.names.len();
                    let name = loop {
                        let name = format!("_$statePath{index}");
                        if self.names.insert(name.clone()) {
                            break name;
                        }
                        index += 1;
                    };
                    let ident = crate::emit::ident(&name);
                    self.declarations.push(ModuleItem::Stmt(crate::emit::const_decl(
                        ident.clone(),
                        expr.clone(),
                    )));
                    ident
                })
                .clone();
            *expr = Expr::Ident(ident);
            return;
        }
        expr.visit_mut_children_with(self);
    }
}
pub(crate) fn hoist(module: &mut Module) {
    let mut names = Names::default();
    module.visit_with(&mut names);
    let mut pass = Hoist { names: names.0, paths: HashMap::new(), declarations: vec![] };
    module.visit_mut_with(&mut pass);
    let offset = module
        .body
        .iter()
        .take_while(|item| match item {
            ModuleItem::ModuleDecl(ModuleDecl::Import(_)) => true,
            ModuleItem::Stmt(Stmt::Expr(stmt)) => {
                matches!(stmt.expr.as_ref(), Expr::Lit(Lit::Str(_)))
            }
            _ => false,
        })
        .count();
    module.body.splice(offset..offset, pass.declarations);
}

#[derive(Clone, Copy, PartialEq)]
enum ReferenceUse {
    Write,
    Receiver,
    DeleteTarget,
}

pub(crate) fn member_access(expr: &Expr) -> Option<(&MemberExpr, Option<bool>)> {
    match crate::utils::unwrap_expr(expr) {
        Expr::Member(member) => Some((member, None)),
        Expr::OptChain(chain) => match chain.base.as_ref() {
            OptChainBase::Member(member) => Some((member, Some(chain.optional))),
            _ => None,
        },
        _ => None,
    }
}

// Build each reference before evaluating the next key, just like a JS MemberExpression.
fn reference(
    expr: &Expr,
    resolve: &impl Fn(&str) -> Option<Ident>,
    usage: ReferenceUse,
) -> Option<Expr> {
    if let Expr::Ident(id) = crate::utils::unwrap_expr(expr)
        && usage != ReferenceUse::DeleteTarget
    {
        return Some(crate::emit::call_ident(
            "_$compiledStateRoot",
            vec![Expr::Ident(resolve(id.sym.as_ref())?)],
        ));
    }
    let (member, optional) = member_access(expr)?;
    if usage == ReferenceUse::Write && optional.is_some() {
        return None;
    }
    let parent_usage = if usage == ReferenceUse::Write { usage } else { ReferenceUse::Receiver };
    let parent = reference(&member.obj, resolve, parent_usage)?;
    let key = match &member.prop {
        MemberProp::Ident(id) => crate::emit::string_expr(id.sym.as_ref()),
        MemberProp::Computed(key) => *key.expr.clone(),
        _ => return None,
    };
    let args = vec![ExprOrSpread { spread: None, expr: Box::new(key) }];
    if let Some(optional) = optional {
        let mut builder_args =
            vec![parent, Expr::Lit(Lit::Bool(Bool { span: DUMMY_SP, value: optional }))];
        if usage == ReferenceUse::DeleteTarget {
            builder_args.push(Expr::Ident(crate::emit::ident("_$compiledStateDelete")));
        }
        let call = Expr::OptChain(OptChainExpr {
            span: DUMMY_SP,
            optional: true,
            base: Box::new(OptChainBase::Call(OptCall {
                span: DUMMY_SP,
                ctxt: Default::default(),
                callee: Box::new(crate::emit::call_ident("_$compiledStateMember", builder_args)),
                args,
                type_args: None,
            })),
        });
        return Some(if usage == ReferenceUse::DeleteTarget {
            Expr::Paren(ParenExpr {
                span: DUMMY_SP,
                expr: Box::new(Expr::Bin(BinExpr {
                    span: DUMMY_SP,
                    op: BinaryOp::NullishCoalescing,
                    left: Box::new(call),
                    right: Box::new(Expr::Lit(Lit::Bool(Bool { span: DUMMY_SP, value: true }))),
                })),
            })
        } else {
            call
        });
    }
    let reference = Expr::Call(CallExpr {
        span: DUMMY_SP,
        ctxt: Default::default(),
        callee: Callee::Expr(Box::new(crate::emit::call_ident(
            "_$compiledStateMember",
            vec![parent],
        ))),
        args,
        type_args: None,
    });
    Some(if usage == ReferenceUse::DeleteTarget {
        crate::emit::call_ident("_$compiledStateDelete", vec![reference])
    } else {
        reference
    })
}
fn reference_value(expr: Expr) -> MemberExpr {
    MemberExpr {
        span: DUMMY_SP,
        obj: Box::new(expr),
        prop: MemberProp::Ident(IdentName::new("value".into(), DUMMY_SP)),
    }
}
pub(crate) fn member_write_target(
    expr: &Expr,
    resolve: &impl Fn(&str) -> Option<Ident>,
) -> Option<MemberExpr> {
    if !matches!(crate::utils::unwrap_expr(expr), Expr::Member(_)) {
        return None;
    }
    reference(expr, resolve, ReferenceUse::Write).map(reference_value)
}

pub(crate) fn array_mutator_name(prop: &MemberProp) -> Option<&str> {
    let name = match prop {
        MemberProp::Ident(key) => key.sym.as_ref(),
        MemberProp::Computed(key) => {
            let Expr::Lit(Lit::Str(key)) = crate::utils::unwrap_expr(&key.expr) else {
                return None;
            };
            key.value.as_str()?
        }
        _ => return None,
    };
    matches!(
        name,
        "push"
            | "pop"
            | "shift"
            | "unshift"
            | "splice"
            | "sort"
            | "reverse"
            | "fill"
            | "copyWithin"
    )
    .then_some(name)
}

fn capture_mutator(
    callee: &Expr,
    optional_method: bool,
    resolve: &impl Fn(&str) -> Option<Ident>,
) -> Option<Box<Expr>> {
    let (member, optional_receiver) = member_access(callee)?;
    let method = array_mutator_name(&member.prop)?;
    let target = reference(&member.obj, resolve, ReferenceUse::Receiver)?;
    let mut args = vec![target, crate::emit::string_expr(method)];
    // false continues an earlier chain; undefined starts a fresh member access.
    if let Some(value) = optional_receiver {
        args.push(Expr::Lit(Lit::Bool(Bool { span: DUMMY_SP, value })));
    } else if optional_method {
        args.push(*Expr::undefined(DUMMY_SP));
    }
    if optional_method {
        args.push(Expr::Lit(Lit::Bool(Bool { span: DUMMY_SP, value: true })));
    }
    Some(Box::new(crate::emit::call_ident("_$compiledStateMutator", args)))
}

pub(crate) fn lower_write(expr: &Expr, resolve: impl Fn(&str) -> Option<Ident>) -> Option<Expr> {
    match expr {
        Expr::Assign(assign) => {
            let left: Box<Expr> = assign.left.as_simple()?.clone().into();
            let target = member_write_target(&left, &resolve)?;
            let mut assign = assign.clone();
            assign.left = AssignTarget::Simple(SimpleAssignTarget::Member(target));
            Some(Expr::Assign(assign))
        }
        Expr::Update(update) => {
            let target = member_write_target(&update.arg, &resolve)?;
            let mut update = update.clone();
            update.arg = Box::new(Expr::Member(target));
            Some(Expr::Update(update))
        }
        Expr::Unary(unary) if unary.op == UnaryOp::Delete => {
            reference(&unary.arg, &resolve, ReferenceUse::DeleteTarget)
        }
        Expr::Call(call) => {
            let Callee::Expr(callee) = &call.callee else { return None };
            // Parentheses can end a chain. Keep this call unconditional so
            // its arguments still run before a missing callee throws.
            let captured = capture_mutator(callee, false, &resolve)?;
            let mut call = call.clone();
            call.callee = Callee::Expr(captured);
            Some(Expr::Call(call))
        }
        Expr::OptChain(chain) => {
            let OptChainBase::Call(call) = chain.base.as_ref() else { return None };
            let captured = capture_mutator(&call.callee, chain.optional, &resolve)?;
            let mut call = call.clone();
            call.callee = captured;
            Some(Expr::OptChain(OptChainExpr {
                span: chain.span,
                optional: true,
                base: Box::new(OptChainBase::Call(call)),
            }))
        }
        _ => None,
    }
}
