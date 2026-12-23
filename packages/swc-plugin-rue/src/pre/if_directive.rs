use swc_core::common::DUMMY_SP;
use swc_core::ecma::ast::*;

use crate::element_component::remove_jsx_attr_ident;
use crate::emit;

const IF_DIRECTIVE_NAME: &str = "v-if";
const ELSE_IF_DIRECTIVE_NAME: &str = "v-else-if";
const ELSE_DIRECTIVE_NAME: &str = "v-else";
const TEXT_DIRECTIVE_NAME: &str = "v-text";
const HTML_DIRECTIVE_NAME: &str = "v-html";
const PRE_DIRECTIVE_NAME: &str = "v-pre";
const ONCE_DIRECTIVE_NAME: &str = "v-once";
const MEMO_DIRECTIVE_NAME: &str = "v-memo";

fn get_attr_value_expr(attr: &JSXAttr) -> Option<Expr> {
    match &attr.value {
        Some(JSXAttrValue::JSXExprContainer(JSXExprContainer {
            expr: JSXExpr::Expr(e), ..
        })) => Some(*e.clone()),
        _ => None,
    }
}

fn get_directive_attr<'a>(el: &'a JSXElement, expected: &str) -> Option<&'a JSXAttr> {
    for a in &el.opening.attrs {
        if let JSXAttrOrSpread::JSXAttr(attr) = a
            && let JSXAttrName::Ident(n) = &attr.name
        {
            let name = n.sym.as_ref();
            if name == expected {
                return Some(attr);
            }
        }
    }
    None
}

pub fn has_pre_directive(el: &JSXElement) -> bool {
    get_directive_attr(el, PRE_DIRECTIVE_NAME).is_some()
}

fn has_once_directive(el: &JSXElement) -> bool {
    get_directive_attr(el, ONCE_DIRECTIVE_NAME).is_some()
}

fn has_memo_directive(el: &JSXElement) -> bool {
    get_directive_attr(el, MEMO_DIRECTIVE_NAME).is_some()
}

/// 从元素上移除所有条件指令属性
/// 说明：保留其他非条件属性不变。
fn remove_directives(el: &mut JSXElement) {
    el.opening.attrs.retain(|a| match a {
        JSXAttrOrSpread::JSXAttr(attr) => match &attr.name {
            JSXAttrName::Ident(n) => {
                let name = n.sym.as_ref();
                !(name == "v-if" || name == "v-else-if" || name == "v-else")
            }
            _ => true,
        },
        _ => true,
    });
}

fn empty_array_expr() -> Expr {
    Expr::Array(ArrayLit { span: DUMMY_SP, elems: vec![] })
}

fn use_memo_expr(el: JSXElement, deps: Expr) -> Expr {
    let hook_id = emit::string_expr(&format!("memo:{}:{}", el.span.lo.0, el.span.hi.0));
    let arrow = Expr::Arrow(ArrowExpr {
        span: DUMMY_SP,
        params: vec![],
        body: Box::new(BlockStmtOrExpr::Expr(Box::new(Expr::JSXElement(Box::new(el))))),
        is_async: false,
        is_generator: false,
        type_params: None,
        return_type: None,
        ctxt: swc_core::common::SyntaxContext::empty(),
    });

    Expr::Call(CallExpr {
        span: DUMMY_SP,
        callee: Callee::Expr(Box::new(Expr::Ident(emit::ident("_$compiledMemo")))),
        args: vec![
            ExprOrSpread { spread: None, expr: Box::new(hook_id) },
            ExprOrSpread { spread: None, expr: Box::new(arrow) },
            ExprOrSpread { spread: None, expr: Box::new(deps) },
        ],
        type_args: None,
        ctxt: swc_core::common::SyntaxContext::empty(),
    })
}

fn jsx_element_or_memo_expr(mut el: JSXElement) -> Expr {
    if let Some(deps) = get_directive_attr(&el, MEMO_DIRECTIVE_NAME).and_then(get_attr_value_expr) {
        remove_jsx_attr_ident(&mut el.opening.attrs, MEMO_DIRECTIVE_NAME);
        return use_memo_expr(el, deps);
    }

    if has_once_directive(&el) {
        remove_jsx_attr_ident(&mut el.opening.attrs, ONCE_DIRECTIVE_NAME);
        return use_memo_expr(el, empty_array_expr());
    }

    Expr::JSXElement(Box::new(el))
}

pub fn memo_or_once_element_expr(el: &JSXElement) -> Option<Expr> {
    if has_pre_directive(el) || (!has_memo_directive(el) && !has_once_directive(el)) {
        return None;
    }

    Some(jsx_element_or_memo_expr(el.clone()))
}

fn transform_text_directive(el: &mut JSXElement) {
    let Some(text_expr) = get_directive_attr(el, TEXT_DIRECTIVE_NAME).and_then(get_attr_value_expr)
    else {
        return;
    };

    remove_jsx_attr_ident(&mut el.opening.attrs, TEXT_DIRECTIVE_NAME);
    el.children = vec![JSXElementChild::JSXExprContainer(JSXExprContainer {
        span: DUMMY_SP,
        expr: JSXExpr::Expr(Box::new(text_expr)),
    })];
}

fn dangerously_set_inner_html_attr(html_expr: Expr) -> JSXAttrOrSpread {
    JSXAttrOrSpread::JSXAttr(JSXAttr {
        span: DUMMY_SP,
        name: JSXAttrName::Ident(emit::ident("dangerouslySetInnerHTML").into()),
        value: Some(JSXAttrValue::JSXExprContainer(JSXExprContainer {
            span: DUMMY_SP,
            expr: JSXExpr::Expr(Box::new(Expr::Object(ObjectLit {
                span: DUMMY_SP,
                props: vec![PropOrSpread::Prop(Box::new(Prop::KeyValue(KeyValueProp {
                    key: PropName::Ident(emit::ident_name("__html")),
                    value: Box::new(html_expr),
                })))],
            }))),
        })),
    })
}

fn transform_html_directive(el: &mut JSXElement) {
    let Some(html_expr) = get_directive_attr(el, HTML_DIRECTIVE_NAME).and_then(get_attr_value_expr)
    else {
        return;
    };

    remove_jsx_attr_ident(&mut el.opening.attrs, HTML_DIRECTIVE_NAME);
    el.opening.attrs.push(dangerously_set_inner_html_attr(html_expr));
    el.children.clear();
}

/// 将条件链构造成嵌套的三元表达式（CondExpr）
/// 输入：chain 为若干 (元素, 条件表达式) 的列表；最后一个若条件为 None，则视为 else 分支
/// 过程：
/// - alt 初始为 null；
/// - 若链末尾是 else（test_last 为 None），则 alt 设为该元素的 JSX；
/// - 然后自后向前遍历链：若存在条件 test，则构建 test ? cons : alt；若无条件（else），alt = cons。
fn build_cond_expr(chain: &[(JSXElement, Option<Expr>)]) -> Expr {
    let mut alt: Expr = Expr::Lit(Lit::Null(Null { span: DUMMY_SP }));
    if let Some((el_last, test_last)) = chain.last()
        && test_last.is_none()
    {
        alt = jsx_element_or_memo_expr(el_last.clone());
    }
    for (el, test) in chain.iter().rev() {
        if let Some(t) = test {
            let cons = jsx_element_or_memo_expr(el.clone());
            alt = Expr::Cond(CondExpr {
                span: DUMMY_SP,
                test: Box::new(t.clone()),
                cons: Box::new(cons),
                alt: Box::new(alt.clone()),
            });
        } else {
            let cons = jsx_element_or_memo_expr(el.clone());
            alt = cons;
        }
    }
    alt
}

/// 将父元素 children 中的 v-if / v-else-if / v-else 连续链改写为一个条件表达式容器
/// 细节：
/// - 仅当遇到以 v-if 开头的元素时，开始尝试构造链；
/// - 链中允许跳过纯空白文本节点；遇到非条件元素或其他子节点类型则链终止；
/// - 移除链上每个元素的条件指令属性，再生成条件表达式；
/// - 用一个 JSXExprContainer 替换掉原链范围。
pub fn transform_element(el: &mut JSXElement) {
    if has_pre_directive(el) {
        return;
    }

    // v-text 等价于把元素内容替换为一个文本表达式：
    // <span v-text={msg}></span> -> <span>{msg}</span>
    transform_text_directive(el);
    // v-html 等价于 React 的 dangerouslySetInnerHTML：
    // <div v-html={html}></div> -> <div dangerouslySetInnerHTML={{ __html: html }}></div>
    transform_html_directive(el);

    let mut i = 0;
    while i < el.children.len() {
        // 当前 child 是否是带 v-if 的元素
        let start_is_if = match &el.children[i] {
            JSXElementChild::JSXElement(e) => {
                let e_ref: &JSXElement = e.as_ref();
                !has_pre_directive(e_ref) && get_directive_attr(e_ref, IF_DIRECTIVE_NAME).is_some()
            }
            _ => false,
        };
        if !start_is_if {
            if let JSXElementChild::JSXElement(e_box) = &el.children[i] {
                let e_ref: &JSXElement = e_box.as_ref();
                if let Some(expr) = memo_or_once_element_expr(e_ref) {
                    el.children[i] = JSXElementChild::JSXExprContainer(JSXExprContainer {
                        span: DUMMY_SP,
                        expr: JSXExpr::Expr(Box::new(expr)),
                    });
                }
            }
            i += 1;
            continue;
        }
        // items 收集链上的元素与对应条件表达式（else 用 None）
        let mut items: Vec<(JSXElement, Option<Expr>)> = vec![];
        let mut j = i;
        let mut got_first = false;
        while j < el.children.len() {
            match &el.children[j] {
                JSXElementChild::JSXText(t) => {
                    // 允许跨越空白文本（例如换行与缩进）
                    if t.value.trim().is_empty() {
                        j += 1;
                        continue;
                    }
                    break;
                }
                JSXElementChild::JSXElement(e_box) => {
                    let e_ref: &JSXElement = e_box.as_ref();
                    if has_pre_directive(e_ref) {
                        break;
                    }
                    let a_if = get_directive_attr(e_ref, IF_DIRECTIVE_NAME);
                    let a_elseif = get_directive_attr(e_ref, ELSE_IF_DIRECTIVE_NAME);
                    let a_else = get_directive_attr(e_ref, ELSE_DIRECTIVE_NAME);
                    if !got_first {
                        if let Some(a) = a_if {
                            // 链的第一个必须是 v-if
                            items.push((*e_box.clone(), get_attr_value_expr(a)));
                            got_first = true;
                            j += 1;
                            continue;
                        } else {
                            break;
                        }
                    } else if let Some(a) = a_elseif {
                        // 中间可以是 v-else-if
                        items.push((*e_box.clone(), get_attr_value_expr(a)));
                        j += 1;
                        continue;
                    } else if a_else.is_some() {
                        // 链末尾可以是 v-else（条件为 None）
                        items.push((*e_box.clone(), None));
                        j += 1;
                        continue;
                    } else {
                        break;
                    }
                }
                _ => break,
            }
        }
        if items.is_empty() {
            i += 1;
            continue;
        }
        // 清理每个元素上的条件指令属性，避免在生成表达式后仍残留
        let mut clean_chain: Vec<JSXElement> = items.iter().map(|(e, _)| e.clone()).collect();
        for c in &mut clean_chain {
            remove_directives(c);
        }
        // 恢复 (元素, 条件表达式) 对，并准备生成条件表达式
        let mut pairs: Vec<(JSXElement, Option<Expr>)> = vec![];
        for (idx, (_, test)) in items.iter().enumerate() {
            pairs.push((clean_chain[idx].clone(), test.clone()));
        }
        let expr = build_cond_expr(&pairs);
        // 将表达式包裹为 JSXExprContainer，并替换掉原 children 的链范围
        let ec = JSXExprContainer { span: DUMMY_SP, expr: JSXExpr::Expr(Box::new(expr)) };
        let new_child = JSXElementChild::JSXExprContainer(ec);
        el.children.splice(i..j, [new_child]);
        // 继续扫描后续 children
        i += 1;
    }
}

#[cfg(test)]
#[path = "if_directive_tests.rs"]
mod tests;
