use super::*;
use std::sync::Arc;
use swc_core::common::{FileName, SourceMap};
use swc_core::ecma::ast::{Module, ModuleItem, Program};
use swc_core::ecma::codegen::{Emitter, text_writer::JsWriter};
use swc_ecma_parser::{Parser, StringInput, Syntax, TsSyntax};

fn parse_expr(src: &str, tsx: bool) -> Expr {
    let cm = Arc::new(SourceMap::default());
    let fm = cm.new_source_file(FileName::Custom("attrs-test.tsx".into()).into(), src.to_string());
    let mut parser = Parser::new(
        Syntax::Typescript(TsSyntax { tsx, ..Default::default() }),
        StringInput::from(&*fm),
        None,
    );
    *parser.parse_expr().expect("parse expr")
}

fn parse_jsx_opening(src: &str) -> JSXOpeningElement {
    match parse_expr(src, true) {
        Expr::JSXElement(el) => el.opening,
        other => panic!("expected JSXElement, got {other:?}"),
    }
}

fn emit_stmts(stmts: Vec<Stmt>) -> String {
    let cm = Arc::new(SourceMap::default());
    let module = Module {
        span: DUMMY_SP,
        body: stmts.into_iter().map(ModuleItem::Stmt).collect(),
        shebang: None,
    };
    let mut buf = Vec::new();
    let mut emitter = Emitter {
        cfg: Default::default(),
        comments: None,
        cm: cm.clone(),
        wr: JsWriter::new(cm, "\n", &mut buf, None),
    };
    emitter.emit_program(&Program::Module(module)).expect("emit stmts");
    String::from_utf8(buf).expect("utf8")
}

fn emit_expr(expr: Expr) -> String {
    emit_stmts(vec![Stmt::Expr(ExprStmt { span: DUMMY_SP, expr: Box::new(expr) })])
}

fn normalize(src: &str) -> String {
    let mut out = String::new();
    let mut prev_space = false;
    for ch in src.chars() {
        if ch.is_whitespace() {
            if !prev_space {
                out.push(' ');
                prev_space = true;
            }
        } else {
            out.push(ch);
            prev_space = false;
        }
    }
    out.trim().to_string()
}

fn transform_module(src: &str) -> String {
    let cm = Arc::new(SourceMap::default());
    let fm = cm.new_source_file(
        FileName::Custom("compiled-attrs-test.tsx".into()).into(),
        src.to_string(),
    );
    let mut parser = Parser::new(
        Syntax::Typescript(TsSyntax { tsx: true, ..Default::default() }),
        StringInput::from(&*fm),
        None,
    );
    let program = parser.parse_program().expect("parse module");
    let transformed = crate::apply(program);
    let mut buf = Vec::new();
    let mut emitter = Emitter {
        cfg: Default::default(),
        comments: None,
        cm: cm.clone(),
        wr: JsWriter::new(cm, "\n", &mut buf, None),
    };
    emitter.emit_program(&transformed).expect("emit transformed module");
    String::from_utf8(buf).expect("utf8")
}

#[test]
fn compiles_proven_scalar_attrs_to_owned_direct_dom_effects() {
    let output = transform_module(
        r#"
import { signal } from '@rue-js/rue';
export const View = () => {
  const state = signal(0);
  return (
  <section
    className={state.get() === 0 ? 'idle' : 'ready'}
    style={String(state.get() === 0 ? 'color:red' : 'color:blue')}
    title={state.get() === 0 ? 'first' : null}
  >
    <input
      value={String(state.get())}
      checked={Boolean(state.get())}
      disabled={Boolean(state.get())}
      multiple={Boolean(state.get())}
    />
  </section>
  );
};
"#,
    );
    let out = normalize(&output);

    assert!(out.contains("from \"@rue-js/rue/internal"), "{output}");
    assert!(!out.contains("from \"@rue-js/rue/internal\""), "{output}");
    assert!(out.contains("_$compiledRoot"), "{output}");
    assert!(out.contains("effect(()=>"), "{output}");
    assert!(out.contains("_$template(\"<section><input></section>\")"), "{output}");
    assert!(out.contains(".content.cloneNode(true)"), "{output}");
    assert!(out.contains("const _el1 = _root"), "{output}");
    assert!(out.contains("const _el2 = _root.childNodes[0]"), "{output}");
    assert!(!out.contains("_$compiledCreateElement"), "{output}");
    assert!(!out.contains("_$compiledAppendChild"), "{output}");
    assert!(!out.contains("document.createElement"), "{output}");
    assert!(out.contains("_$setClassName(_el1"), "{output}");
    assert!(out.contains("_el1.style.cssText"), "{output}");
    assert!(out.contains("_el1.removeAttribute(\"title\")"), "{output}");
    assert!(out.contains("_$setValue(_el2"), "{output}");
    assert!(out.contains(".checked ="), "{output}");
    assert!(out.contains(".disabled ="), "{output}");
    assert!(out.contains(".multiple ="), "{output}");
    assert!(!out.contains("watchEffect"), "{output}");
    assert!(!out.contains("_$setStyle"), "{output}");
    assert!(!out.contains("_$setAttribute"), "{output}");
    assert!(!out.contains("_$setChecked"), "{output}");
    assert!(!out.contains("_$setDisabled"), "{output}");
}

#[test]
fn compiles_proven_rue_reactive_members_in_native_attrs() {
    let output = transform_module(
        r#"
import { ref, reactive } from '@rue-js/rue';
export const View = () => {
  const label = ref('ready');
  const form = reactive({ className: 'active', style: 'color:red', checked: true });
  return <input className={form.className} style={form.style} title={label.value}
    value={label.value} checked={form.checked} disabled={form.checked} />;
};
"#,
    );
    let out = normalize(&output);

    assert!(out.contains("_$compiledRoot"), "{output}");
    assert!(out.contains("effect(()=>"), "{output}");
    assert!(out.contains("form.className"), "{output}");
    assert!(out.contains("form.style"), "{output}");
    assert!(out.contains("label.value"), "{output}");
    assert!(!out.contains("watchEffect"), "{output}");
    assert!(!out.contains("vapor("), "{output}");
}

#[test]
fn compiles_static_key_reactive_style_records_without_vapor() {
    let output = transform_module(
        r#"
import { ref } from '@rue-js/rue';
export const View = () => {
  const color = ref('green');
  return <p style={{ color: color.value, opacity: 0.75, 'background-color': color.value }} />;
};
"#,
    );
    let out = normalize(&output);

    assert!(out.contains("_$compiledRoot"), "{output}");
    assert!(out.contains("effect(()=>"), "{output}");
    assert!(out.contains("color.value"), "{output}");
    assert!(out.contains("Object.is"), "{output}");
    assert!(out.contains(".style.color"), "{output}");
    assert!(out.contains(".style.opacity"), "{output}");
    assert!(out.contains(".style.setProperty(\"background-color\""), "{output}");
    assert!(!out.contains("watchEffect"), "{output}");
    assert!(!out.contains("_$setStyle"), "{output}");
    assert!(!out.contains("vapor("), "{output}");
}

#[test]
fn compiles_unsafe_style_records_with_the_shared_style_helper() {
    for source in [
        r#"
import { ref } from '@rue-js/rue';
export const View = () => {
  const color = ref('green');
  const base = { opacity: 0.75 };
  return <p style={{ ...base, color: color.value }} />;
};
"#,
        r#"
import { ref } from '@rue-js/rue';
export const View = () => {
  const color = ref('green');
  const property = 'color';
  return <p style={{ [property]: color.value }} />;
};
"#,
        r#"
export const View = () => <p style={{ color: loadColor() }} />;
"#,
    ] {
        let output = transform_module(source);
        let out = normalize(&output);

        assert!(out.contains("from \"@rue-js/rue/internal"), "{output}");
        assert!(out.contains("effect"), "{output}");
        assert!(!out.contains("_$setStyle"), "{output}");
        assert!(out.contains("_$compiledRoot"), "{output}");
        assert!(!out.contains("vapor("), "{output}");
    }
}

#[test]
fn compiles_unproven_attr_values_with_guarded_dom_effects() {
    let output = transform_module(
        r#"
const makeStyle = () => ({ color: 'red' });
export const View = () => <div style={makeStyle()} title={loadValue()} />;
"#,
    );
    let out = normalize(&output);

    assert!(out.contains("from \"@rue-js/rue/internal"), "{output}");
    assert!(out.contains("effect"), "{output}");
    assert!(!out.contains("_$setStyle"), "{output}");
    assert!(out.contains(".setAttribute(\"title\""), "{output}");
    assert!(out.contains("_$compiledRoot"), "{output}");
}

#[test]
fn compiles_shadowed_scalar_constructors_without_assuming_scalar_results() {
    let output = transform_module(
        r#"
import { signal } from '@rue-js/rue';
export const View = () => {
  const state = signal(0);
  const String = (value: unknown) => ({ value });
  return <div title={String(state.get())} />;
};
"#,
    );
    let out = normalize(&output);

    assert!(out.contains("from \"@rue-js/rue/internal"), "{output}");
    assert!(out.contains(".setAttribute(\"title\""), "{output}");
    assert!(out.contains("_$compiledRoot"), "{output}");
}

#[test]
fn compiles_native_events_and_refs_to_owned_browser_operations() {
    let output = transform_module(
        r#"
export const View = (props) => (
  <section>
    <button ref={props.buttonRef} onClick={props.onClick} onFocusCapture={props.onFocus}>
      Save
    </button>
  </section>
);
"#,
    );
    let out = normalize(&output);
    let compiled_import = output
        .lines()
        .find(|line| line.contains("@rue-js/rue/internal/reactive"))
        .expect("compiled runtime import");

    assert!(out.contains("from \"@rue-js/rue/internal"), "{output}");
    assert!(compiled_import.contains("onOwnerCleanup"), "{output}");
    assert!(out.contains("_$compiledRoot"), "{output}");
    assert!(out.contains("onOwnerCleanup"), "{output}");
    assert!(out.contains(".addEventListener(\"click\", __event"), "{output}");
    assert!(out.contains(".removeEventListener(\"click\", __event"), "{output}");
    assert!(out.contains(".addEventListener(\"focus\", __event"), "{output}");
    assert!(out.contains(".removeEventListener(\"focus\", __event"), "{output}");
    assert!(out.contains("capture: true"), "{output}");
    assert!(out.contains("_$compiledPropsGet(props, \"onClick\")"), "{output}");
    assert!(out.contains(r#"()=>_$compiledPropsGet(props, "buttonRef")"#), "{output}");
    assert!(!out.contains("_$addEventListener"), "{output}");
    assert_eq!(out.matches("_$compiledBindUseRef(").count(), 1, "{output}");
    assert!(!out.contains("from \"@rue-js/rue/internal\""), "{output}");
}

#[test]
fn native_event_receivers_read_handler_and_method_once() {
    let compiled = transform_module("export const View = () => <button onClick={read()} />;");
    let mut stmts = Vec::new();
    emit_attrs_for(&mut stmts, &ident("el"), &parse_jsx_opening("<button onClick={read()} />"));
    for output in [compiled, emit_stmts(stmts)] {
        let out = normalize(&output);
        assert_eq!(out.matches("read()").count(), 1, "{output}");
        assert_eq!(out.matches(".handleEvent").count(), 1, "{output}");
        assert!(out.contains("_handler.call("), "{output}");
        assert!(out.contains("_method.call("), "{output}");
        assert_eq!(out.matches(", $event)").count(), 2, "{output}");
    }
}

#[test]
fn compiles_focus_and_blur_events_with_native_capture_semantics() {
    let output = transform_module(
        r#"
export const View = (props) => (
  <section
    onFocus={props.onFocus}
    onBlur={props.onBlur}
    onFocusCapture={props.onFocusCapture}
    onBlurCapture={props.onBlurCapture}
  />
);
"#,
    );
    let out = normalize(&output);

    assert!(out.contains(".addEventListener(\"focusin\""), "{output}");
    assert!(out.contains(".removeEventListener(\"focusin\""), "{output}");
    assert!(out.contains(".addEventListener(\"focusout\""), "{output}");
    assert!(out.contains(".removeEventListener(\"focusout\""), "{output}");
    assert!(out.contains(".addEventListener(\"focus\", __event3, __event3_options)"), "{output}");
    assert!(
        out.contains(".removeEventListener(\"focus\", __event3, __event3_options)"),
        "{output}"
    );
    assert!(out.contains(".addEventListener(\"blur\", __event4, __event4_options)"), "{output}");
    assert!(out.contains(".removeEventListener(\"blur\", __event4, __event4_options)"), "{output}");
    assert_eq!(out.matches("capture: true").count(), 2, "{output}");
}

#[test]
fn preserves_pointer_capture_event_names_in_both_phases() {
    for (prop, name, capture) in [
        ("onGotPointerCapture", "gotpointercapture", false),
        ("onGotPointerCaptureCapture", "gotpointercapture", true),
        ("onLostPointerCapture", "lostpointercapture", false),
        ("onLostPointerCaptureCapture", "lostpointercapture", true),
    ] {
        let spec = compiled_event_spec(prop).unwrap();
        assert_eq!(spec.name, name);
        assert_eq!(spec.capture, capture);
    }
}

#[test]
fn delegates_only_zero_parameter_static_bubbling_event_arrows() {
    let output = transform_module(
        r#"
export const View = () => (
  <section>
    <button onClick={() => select(1)}>Delegated</button>
    <button onClick={(event) => selectEvent(event)}>Event parameter</button>
    <button onClickCapture={() => capture()}>Capture</button>
    <button onMouseEnter={() => enter()}>Non bubbling</button>
    <button onClick={dynamicHandler}>Dynamic</button>
  </section>
);
"#,
    );
    let out = normalize(&output);

    assert_eq!(out.matches("_$compiledDelegateEvent(").count(), 1, "{output}");
    assert!(out.contains("_$compiledDelegateEvent("), "{output}");
    assert_eq!(out.matches(".addEventListener(").count(), 4, "{output}");
    assert_eq!(out.matches(".removeEventListener(").count(), 4, "{output}");
    assert!(out.contains("capture: true"), "{output}");
    assert!(out.contains("()=>()=>select(1)"), "{output}");
}

#[test]
fn compiles_complex_events_and_refs_without_legacy_fallback() {
    let output = transform_module(
        r#"
export const Modified = () => <button onClick={e => { e.stopPropagation(); handleClick(e); }}>Modified</button>;
export const DynamicEvents = () => <button {...eventProps}>Dynamic</button>;
export const DynamicRef = () => <button ref={chooseRef()}>Ref</button>;
import { Panel } from './compiled-components';
export const ComponentRef = () => <Panel ref={panelRef} />;
export const EventBoundary = () => <div onClick={handleClick}><Panel /></div>;
"#,
    );
    let out = normalize(&output);

    assert!(out.contains("from \"@rue-js/rue/internal"), "{output}");
    assert!(out.contains("stopPropagation"), "{output}");
    assert!(out.contains("_$compiledSpreadAttributes"), "{output}");
    assert!(out.contains("_$compiledBindUseRef"), "{output}");
    assert!(out.contains("_$createComponent"), "{output}");
    assert!(out.contains("_$compiledRoot"), "{output}");
}

#[test]
fn extracts_static_literals_strings_truthy_values_and_style_objects() {
    assert!(matches!(
        get_static_literal_value_expr(&parse_expr("'hello'", false)),
        Some(Expr::Lit(Lit::Str(s))) if s.value.as_str().unwrap_or("") == "hello"
    ));
    assert!(matches!(
        get_static_literal_value_expr(&parse_expr("42", false)),
        Some(Expr::Lit(Lit::Num(n))) if n.value == 42.0
    ));
    assert!(matches!(
        get_static_literal_value_expr(&parse_expr("true", false)),
        Some(Expr::Lit(Lit::Bool(b))) if b.value
    ));
    assert!(matches!(
        get_static_literal_value_expr(&parse_expr("null", false)),
        Some(Expr::Lit(Lit::Null(_)))
    ));
    assert!(matches!(
        get_static_literal_value_expr(&parse_expr("undefined", false)),
        Some(Expr::Ident(id)) if id.sym.as_ref() == "undefined"
    ));
    assert!(matches!(
        get_static_literal_value_expr(&parse_expr("void 0", false)),
        Some(Expr::Unary(u)) if matches!(u.op, UnaryOp::Void)
    ));
    assert!(get_static_literal_value_expr(&parse_expr("!ready", false)).is_none());
    assert!(get_static_literal_value_expr(&parse_expr("count + 1", false)).is_none());

    assert!(matches!(
        get_static_attr_expr(true, "title", &parse_expr("1", false)),
        Some(Some(Expr::Lit(Lit::Str(s)))) if s.value.as_str().unwrap_or("") == "1"
    ));
    assert!(matches!(get_static_attr_expr(true, "title", &parse_expr("false", false)), Some(None)));
    assert!(matches!(
        get_static_attr_expr(true, "aria-expanded", &parse_expr("false", false)),
        Some(Some(Expr::Lit(Lit::Str(s)))) if s.value.as_str().unwrap_or("") == "false"
    ));
    assert!(matches!(
        get_static_attr_expr(true, "title", &parse_expr("true", false)),
        Some(Some(Expr::Lit(Lit::Str(s)))) if s.value.as_str().unwrap_or("") == "true"
    ));
    assert!(matches!(get_static_attr_expr(true, "title", &parse_expr("null", false)), Some(None)));
    assert!(matches!(
        get_static_attr_expr(true, "title", &parse_expr("undefined", false)),
        Some(None)
    ));
    assert!(matches!(
        get_static_attr_expr(true, "title", &parse_expr("void 0", false)),
        Some(None)
    ));
    assert!(get_static_attr_expr(true, "title", &parse_expr("!ready", false)).is_none());
    assert!(get_static_stringified_expr(&parse_expr("null", false)).is_none());
    assert!(get_static_stringified_expr(&parse_expr("false", false)).is_none());
    assert_eq!(get_static_truthy_bool(&parse_expr("''", false)), Some(false));
    assert_eq!(get_static_truthy_bool(&parse_expr("'x'", false)), Some(true));
    assert_eq!(get_static_truthy_bool(&parse_expr("0", false)), Some(false));
    assert_eq!(get_static_truthy_bool(&parse_expr("7", false)), Some(true));
    assert_eq!(
        get_static_truthy_bool(&Expr::Lit(Lit::Num(Number {
            span: DUMMY_SP,
            value: f64::NAN,
            raw: None,
        }))),
        Some(false)
    );
    assert_eq!(get_static_truthy_bool(&parse_expr("null", false)), Some(false));
    assert_eq!(get_static_truthy_bool(&parse_expr("undefined", false)), Some(false));
    assert_eq!(get_static_truthy_bool(&parse_expr("void 0", false)), Some(false));
    assert_eq!(get_static_truthy_bool(&parse_expr("!ready", false)), None);
    assert_eq!(get_static_truthy_bool(&parse_expr("count", false)), None);

    let style_expr =
        get_static_style_expr(&parse_expr("({ color: 'red', hidden: false, size: 2 })", false))
            .expect("static style expr");
    let style_out = normalize(&emit_expr(style_expr));
    assert!(style_out.contains(&normalize("color: 'red'")));
    assert!(style_out.contains(&normalize("hidden: false")));
    assert!(style_out.contains(&normalize("size: 2")));

    assert!(get_static_style_expr(&parse_expr("({ color: tone })", false)).is_none());
    assert!(get_static_style_expr(&parse_expr("({ color })", false)).is_none());
    assert!(get_static_style_expr(&parse_expr("({ ...style })", false)).is_none());

    assert!(matches!(
        get_static_style_expr(&parse_expr("'color:red'", false)),
        Some(Expr::Lit(Lit::Str(s))) if s.value.as_str().unwrap_or("") == "color:red"
    ));
    assert!(matches!(
        get_static_style_expr(&parse_expr("3", false)),
        Some(Expr::Lit(Lit::Num(n))) if n.value == 3.0
    ));
    assert!(matches!(
        get_static_style_expr(&parse_expr("true", false)),
        Some(Expr::Lit(Lit::Bool(b))) if b.value
    ));
    assert!(matches!(
        get_static_style_expr(&parse_expr("null", false)),
        Some(Expr::Lit(Lit::Null(_)))
    ));
    assert!(matches!(
        get_static_style_expr(&parse_expr("undefined", false)),
        Some(Expr::Ident(id)) if id.sym.as_ref() == "undefined"
    ));
    assert!(matches!(
        get_static_style_expr(&parse_expr("void 0", false)),
        Some(Expr::Unary(u)) if matches!(u.op, UnaryOp::Void)
    ));
    assert!(get_static_style_expr(&parse_expr("!ready", false)).is_none());
}

#[test]
fn emits_static_expr_attrs_for_special_cases() {
    let target = ident("el");
    let mut stmts = Vec::new();

    assert!(try_emit_static_expr_attr(
        true,
        &mut stmts,
        &target,
        "style",
        &parse_expr("({ color: 'red' })", false)
    ));
    assert!(try_emit_static_expr_attr(
        true,
        &mut stmts,
        &target,
        "className",
        &parse_expr("'active'", false)
    ));
    assert!(try_emit_static_expr_attr(true, &mut stmts, &target, "value", &parse_expr("7", false)));
    assert!(try_emit_static_expr_attr(
        true,
        &mut stmts,
        &target,
        "disabled",
        &parse_expr("true", false)
    ));
    assert!(try_emit_static_expr_attr(
        true,
        &mut stmts,
        &target,
        "multiple",
        &parse_expr("false", false)
    ));
    assert!(try_emit_static_expr_attr(
        true,
        &mut stmts,
        &target,
        "checked",
        &parse_expr("true", false)
    ));
    assert!(try_emit_static_expr_attr(
        true,
        &mut stmts,
        &target,
        "title",
        &parse_expr("42", false)
    ));
    assert!(!try_emit_static_expr_attr(
        true,
        &mut stmts,
        &target,
        "title",
        &parse_expr("count + 1", false)
    ));

    let out = normalize(&emit_stmts(stmts));
    assert!(out.contains(&normalize("_$setStyle(el, { color: 'red' })")));
    assert!(out.contains(&normalize("_$setClassName(el, 'active')")));
    assert!(out.contains(&normalize("_$setValue(el, 7)")));
    assert!(out.contains(&normalize("_$setDisabled(el, true)")));
    assert!(out.contains(&normalize("el.multiple = false")));
    assert!(out.contains(&normalize("_$setChecked(el, true)")));
    assert!(out.contains(&normalize("_$setAttribute(el, \"title\", \"42\")")));
}

#[test]
fn emits_static_string_expr_and_bare_boolean_attrs() {
    let target = ident("el");
    let opening = parse_jsx_opening(
        "<input className=\"field\" disabled=\"\" dangerouslySetInnerHTML=\"<b>safe</b>\" title=\"hello\" style={{ color: 'red' }} value={1} checked={false} multiple={true} />",
    );
    let mut stmts = Vec::new();
    emit_attrs_for(&mut stmts, &target, &opening);

    let out = normalize(&emit_stmts(stmts));
    assert!(out.contains(&normalize("_$setClassName(el, \"field\")")));
    assert!(out.contains(&normalize("_$setDisabled(el, true)")));
    assert!(out.contains(&normalize("_$setInnerHTML(el, \"<b>safe</b>\")")));
    assert!(out.contains(&normalize("_$setAttribute(el, \"title\", \"hello\")")));
    assert!(out.contains(&normalize("_$setStyle(el, { color: 'red' })")));
    assert!(out.contains(&normalize("_$setValue(el, 1)")));
    assert!(out.contains(&normalize("_$setChecked(el, false)")));
    assert!(out.contains(&normalize("el.multiple = true")));

    let bare_opening =
        parse_jsx_opening("<input disabled checked multiple data-ready aria-hidden />");
    let mut bare_stmts = Vec::new();
    emit_attrs_for(&mut bare_stmts, &target, &bare_opening);
    let bare_out = normalize(&emit_stmts(bare_stmts));
    assert!(bare_out.contains(&normalize("_$setDisabled(el, true)")));
    assert!(bare_out.contains(&normalize("_$setChecked(el, true)")));
    assert!(bare_out.contains(&normalize("_$setAttribute(el, \"multiple\", \"\")")));
    assert!(bare_out.contains(&normalize("_$setAttribute(el, \"data-ready\", \"true\")")));
    assert!(bare_out.contains(&normalize("_$setAttribute(el, \"aria-hidden\", \"true\")")));
}

#[test]
fn emits_dynamic_attrs_events_namespaced_attrs_and_spreads() {
    let target = ident("el");
    let opening = parse_jsx_opening(
        "<select value={selected} multiple={isMulti} className={klass} style={styleObj} dangerouslySetInnerHTML={htmlObj} onClick={handleClick} data-id={id} ns:name=\"keep\" />",
    );
    let mut stmts = Vec::new();
    emit_attrs_for(&mut stmts, &target, &opening);

    let out = normalize(&emit_stmts(stmts));
    assert!(out.contains(&normalize("effect(()=>{ _$setValue(el, selected); })")));
    assert!(out.contains(&normalize("el.multiple = !!(isMulti)")));
    assert!(out.contains(&normalize("_$setClassName(el, (klass))")));
    assert!(out.contains(&normalize("const el_style = (styleObj); _$setStyle(el, el_style);")));
    assert!(out.contains(&normalize("const __obj = (htmlObj);")));
    assert!(out.contains(&normalize(
        "_$setInnerHTML(el, __obj && \"__html\" in __obj ? __obj.__html : \"\")"
    )));
    assert!(out.contains(".addEventListener(\"click\""), "{out}");
    assert!(out.contains("onScopeDispose"), "{out}");
    assert!(out.contains("el.removeAttribute(\"data-id\")"), "{out}");
    assert!(out.contains("_$setAttribute(el, \"data-id\", String("), "{out}");
    assert!(out.contains("_$setAttribute(el, \"ns:name\", \"keep\")"), "{out}");

    let spread_opening = parse_jsx_opening("<select {...spread} />");
    let mut spread_stmts = Vec::new();
    emit_attrs_for(&mut spread_stmts, &target, &spread_opening);
    let spread_out = normalize(&emit_stmts(spread_stmts));
    assert!(
        spread_out.contains(&normalize("effect(()=>{ _$spreadAttributes(el, (spread), []); })"))
    );
}

#[test]
fn emits_dynamic_open_as_a_boolean_dom_property() {
    let target = ident("el");
    let opening = parse_jsx_opening("<details open={expanded} />");
    let mut stmts = Vec::new();
    emit_attrs_for(&mut stmts, &target, &opening);

    let out = normalize(&emit_stmts(stmts));
    assert!(out.contains(&normalize("effect(()=>{ el.open = !!(expanded); })")));
    assert!(!out.contains("_$setAttribute"));
}

#[test]
fn emits_dynamic_ref_and_controlled_input_attrs() {
    let target = ident("el");
    let opening = parse_jsx_opening(
        "<input ref={inputRef} value={form.value} disabled={form.disabled} checked={form.checked} />",
    );
    let mut stmts = Vec::new();
    emit_attrs_for(&mut stmts, &target, &opening);

    let out = normalize(&emit_stmts(stmts));
    assert!(out.contains(&normalize("_$compiledBindUseRef(el, ()=>(inputRef));")));
    assert!(!out.contains("onBeforeUnmount"));
    assert!(out.contains(&normalize("effect(()=>{ _$setValue(el, form.value); })")));
    assert!(out.contains(&normalize("effect(()=>{ _$setDisabled(el, form.disabled); })")));
    assert!(out.contains(&normalize("effect(()=>{ _$setChecked(el, !!(form.checked)); })")));
}

#[test]
fn covers_dynamic_attr_false_edges_for_member_roots_and_non_ident_attrs() {
    let target = ident("el");

    let member_opening = parse_jsx_opening("<UI.Input value={form.value} />");
    let mut member_stmts = Vec::new();
    emit_attrs_for(&mut member_stmts, &target, &member_opening);
    let member_out = normalize(&emit_stmts(member_stmts));
    assert!(member_out.contains(&normalize("effect(()=>{ _$setValue(el, form.value); })")));

    let mixed_opening = parse_jsx_opening(
        "<select className={klass + suffix} value={selected} data:track={id} {...spread} />",
    );
    let mut mixed_stmts = Vec::new();
    emit_attrs_for(&mut mixed_stmts, &target, &mixed_opening);
    let mixed_out = normalize(&emit_stmts(mixed_stmts));
    assert!(mixed_out.contains("_$spreadAttributes(el, ({"), "{mixed_out}");
    assert!(mixed_out.contains("className: klass + suffix"), "{mixed_out}");
    assert!(mixed_out.contains("value: selected"), "{mixed_out}");
    assert!(mixed_out.contains("\"data:track\": id"), "{mixed_out}");
    assert!(mixed_out.contains("...spread"), "{mixed_out}");
}

#[test]
fn emits_string_boolean_attrs_and_skips_empty_expr_attrs() {
    let target = ident("el");
    let mut opening = parse_jsx_opening("<input aria-hidden data-editor-content inert />");
    opening.attrs.push(JSXAttrOrSpread::JSXAttr(JSXAttr {
        span: DUMMY_SP,
        name: JSXAttrName::Ident(ident_name("data-id")),
        value: Some(JSXAttrValue::JSXExprContainer(JSXExprContainer {
            span: DUMMY_SP,
            expr: JSXExpr::JSXEmptyExpr(JSXEmptyExpr { span: DUMMY_SP }),
        })),
    }));
    let mut stmts = Vec::new();
    emit_attrs_for(&mut stmts, &target, &opening);

    let out = emit_stmts(stmts);
    assert!(out.contains("_$setAttribute(el, \"aria-hidden\", \"true\")"));
    assert!(out.contains("_$setAttribute(el, \"data-editor-content\", \"true\")"));
    assert!(!out.contains("data-id"));
    assert!(!out.contains("inert"));
}

#[test]
fn native_key_is_structural_metadata_only() {
    let target = ident("el");
    let opening = parse_jsx_opening("<div key={row.id} title={row.title} />");
    let mut stmts = Vec::new();

    emit_attrs_for(&mut stmts, &target, &opening);

    let out = normalize(&emit_stmts(stmts));
    assert!(!out.contains("\"key\""), "native key must not become a DOM attribute: {out}");
    assert!(
        out.contains("el.removeAttribute(\"title\")")
            && out.contains("_$setAttribute(el, \"title\", String("),
        "ordinary native attributes must still be emitted: {out}"
    );
}

#[test]
fn native_fields_only_import_the_value_control_adapter() {
    let output = transform_module(
        r#"
import { signal } from '@rue-js/rue';
export const state = signal('red');
export const View = () => <section style={String(state.get())}>
  <input value={state.get()} checked={Boolean(state.get())} required={Boolean(state.get())}/>
  <svg><circle className={state.get()} /></svg>
</section>;
"#,
    );
    for token in ["_$setStyle", "_$setAttribute", "patchStyle", "patchChildren"] {
        assert!(!output.contains(token), "unexpected {token}: {output}");
    }
    assert!(output.contains(".cssText ="), "{output}");
    assert!(output.contains("_$setValue("), "{output}");
    assert!(output.contains(".required ="), "{output}");
    assert!(output.contains("_$setClassName("), "{output}");
}

#[test]
fn emits_dynamic_selected_as_a_boolean_dom_property() {
    let target = ident("el");
    let opening = parse_jsx_opening("<option selected={source.type === 'MYSQL'} />");
    let mut stmts = Vec::new();
    emit_attrs_for(&mut stmts, &target, &opening);
    let out = normalize(&emit_stmts(stmts));
    assert!(out.contains("el.selected = !!"), "{out}");
    assert!(!out.contains("_$setAttribute"), "{out}");
}

#[test]
fn preserves_namespaced_svg_attributes_in_compiled_and_vapor_paths() {
    let output = transform_module(
        r##"
import { ref } from '@rue-js/rue';
export const StaticSvg = () => (
  <svg><use xlink:href="#icon" /><text xml:lang="en">x</text></svg>
);
export const DynamicSvg = () => {
  const href = ref('#a');
  return <svg><use xlink:href={href.value} /></svg>;
};
"##,
    );
    let out = normalize(&output);
    assert!(
        out.contains("setAttributeNS(\"http://www.w3.org/1999/xlink\", \"xlink:href\", \"#icon\")"),
        "{output}"
    );
    assert!(
        out.contains(
            "setAttributeNS(\"http://www.w3.org/XML/1998/namespace\", \"xml:lang\", \"en\")"
        ),
        "{output}"
    );
    assert!(
        out.contains("removeAttributeNS(\"http://www.w3.org/1999/xlink\", \"href\")"),
        "{output}"
    );

    let target = ident("el");
    let opening = parse_jsx_opening("<use xlink:href=\"#icon\" xml:lang={lang} />");
    let mut stmts = Vec::new();
    emit_attrs_for(&mut stmts, &target, &opening);
    let vapor_out = normalize(&emit_stmts(stmts));
    assert!(vapor_out.contains("xlink:href"), "{vapor_out}");
    assert!(vapor_out.contains("xml:lang"), "{vapor_out}");
}

#[test]
fn omits_static_null_undefined_void_and_false_attribute_literals() {
    let output = transform_module(
        r#"
export const View = () => (
  <div
    className={null}
    data-n={null}
    title={undefined}
    aria-label={null}
    dir={false}
    data-u={void 0}
    aria-expanded={false}
    data-flag={false}
  >x</div>
);
"#,
    );
    let out = normalize(&output);
    assert!(!out.contains("\"class\""), "{output}");
    assert!(!out.contains("\"data-n\""), "{output}");
    assert!(!out.contains("\"title\""), "{output}");
    assert!(!out.contains("\"aria-label\""), "{output}");
    assert!(!out.contains("\"dir\""), "{output}");
    assert!(!out.contains("\"data-u\""), "{output}");
    assert!(out.contains("setAttribute(\"aria-expanded\", \"false\")"), "{output}");
    assert!(out.contains("setAttribute(\"data-flag\", \"false\")"), "{output}");
}

#[test]
fn decodes_html_entities_in_jsx_attribute_strings_without_touching_js_expressions() {
    let output = transform_module(
        r#"
export const View = () => (
  <div title="a &amp; b &quot;c&quot;" data-x="&lt;tag&gt;" data-expr={"a &amp; b"}>x</div>
);
"#,
    );
    let out = normalize(&output);
    assert!(
        out.contains(r#"setAttribute("title", 'a & b "c"')"#)
            || out.contains(r#"setAttribute("title", "a & b \"c\"")"#),
        "{output}"
    );
    assert!(out.contains(r#"setAttribute("data-x", "<tag>")"#), "{output}");
    assert!(out.contains(r#"setAttribute("data-expr", "a &amp; b")"#), "{output}");
}

#[test]
fn merges_spread_with_earlier_attrs_and_multiple_spreads_in_source_order() {
    let output = transform_module(
        r#"
import { ref } from '@rue-js/rue';
export const cls = ref('a');
export const extra = ref({ id: 'from-spread' });
export const first = ref({ id: 'a1', title: 't1' });
export const second = ref({ id: 'b1', title: 't2' });
export const A = () => <div class={cls.value} {...extra.value}>x</div>;
export const B = () => <div id="base" {...extra.value}>x</div>;
export const C = () => <div {...first.value} {...second.value}>x</div>;
"#,
    );
    let out = normalize(&output);
    assert_eq!(out.matches("_$compiledSpreadAttributes(").count(), 3, "{output}");
    assert!(out.contains("class: cls.value, ...extra.value"), "{output}");
    assert!(out.contains("id: \"base\", ...extra.value"), "{output}");
    assert!(out.contains("...first.value, ...second.value"), "{output}");
}

#[test]
fn vapor_fallback_dynamic_attrs_remove_on_null_or_undefined_instead_of_stringifying() {
    let output = transform_module(
        r#"
import { ref } from '@rue-js/rue';
export const val = ref<string | null>(null);
export const View = () => (
  <div dangerouslySetInnerHTML={{ __html: 'x' }} data-v={val.value} title={val.value} />
);
"#,
    );
    let out = normalize(&output);
    assert!(out.contains("removeAttribute(\"data-v\")"), "{output}");
    assert!(out.contains("removeAttribute(\"title\")"), "{output}");
    assert!(!out.contains("_$setAttribute(_root, \"data-v\", String((val.value)))"), "{output}");
    assert!(!out.contains("_$setAttribute(_root, \"title\", String((val.value)))"), "{output}");
}

#[test]
fn routes_compiled_form_value_and_class_name_through_runtime_helpers() {
    let output = transform_module(
        r#"
import { signal } from '@rue-js/rue';
export const text = signal('');
export const on = signal(true);
export const View = () => (
  <section className={{ active: on.get(), off: !on.get() }}>
    <input value={text.get()} />
    <textarea value={text.get()} />
    <option value={text.get()} />
  </section>
);
"#,
    );
    let out = normalize(&output);
    assert!(out.contains("_$setClassName("), "{output}");
    assert_eq!(out.matches("_$setValue(").count(), 3, "{output}");
    assert!(!out.contains(".setAttribute(\"class\""), "{output}");
}

#[test]
fn serializes_native_enumerated_booleans_in_templates() {
    let output = transform_module(
        r#"export const View = () => <div draggable={false} spellCheck={true} contentEditable={false} aria-expanded={false} data-ready={false} disabled={false}><span onClick={handle}>text</span></div>;"#,
    );
    assert!(output.contains("_$template("), "{output}");
    let lower = output.to_ascii_lowercase();
    for attr in [
        "draggable=\"false\"",
        "spellcheck=\"true\"",
        "contenteditable=\"false\"",
        "aria-expanded=\"false\"",
        "data-ready=\"false\"",
    ] {
        assert!(lower.contains(attr), "{output}");
    }
    assert!(!lower.contains("disabled"), "{output}");
}

#[test]
fn writes_native_enumerated_booleans_after_spreads() {
    let output = transform_module(
        r#"
export const Before = () => <div draggable={true} {...props} />;
export const After = () => <div {...props} draggable={false} disabled={false} />;
export const Static = () => <div draggable={true} />;
export const Dynamic = () => <div draggable={enabled.value} />;
"#,
    );
    let out = normalize(&output);
    assert!(out.contains("draggable: true, ...props"), "{output}");
    assert!(out.contains("\"draggable\", \"disabled\""), "{output}");
    assert!(out.contains("setAttribute(\"draggable\", \"true\")"), "{output}");
    assert!(out.contains("setAttribute(\"draggable\", \"false\")"), "{output}");
    assert!(out.contains(".disabled = false"), "{output}");
    assert!(out.contains("setAttribute(\"draggable\", String("), "{output}");
    assert!(!out.contains("=== false"), "{output}");
}

#[test]
fn maps_double_click_once_per_phase() {
    let output = transform_module(
        "export const View = () => <button onDoubleClick={bubble} onDoubleClickCapture={capture} />;",
    );
    let out = normalize(&output);
    for method in ["addEventListener", "removeEventListener"] {
        assert_eq!(out.matches(&format!("{method}(\"dblclick\"")).count(), 2, "{output}");
        assert!(out.contains(&format!("{method}(\"dblclick\", __event1)")), "{output}");
        assert!(
            out.contains(&format!("{method}(\"dblclick\", __event2, __event2_options)")),
            "{output}"
        );
    }
    assert_eq!(out.matches("capture: true").count(), 1, "{output}");
}

#[test]
fn binds_member_refs_with_a_live_reader() {
    let output = transform_module("export const View = () => <input ref={current.value} />;");
    let out = normalize(&output);
    assert_eq!(out.matches("_$compiledBindUseRef(").count(), 1, "{output}");
    assert!(out.contains(", ()=>current.value)"), "{output}");
    assert!(!out.contains("onOwnerCleanup("), "{output}");
    for reference in ["handle", "objectRef", "(el) => record(el)"] {
        let output =
            transform_module(&format!("export const View = () => <input ref={{{reference}}} />;"));
        assert!(output.contains("typeof __ref"), "{output}");
        assert!(output.contains(".current = null"), "{output}");
        assert_eq!(output.matches("onOwnerCleanup(").count(), 1, "{output}");
        assert!(!output.contains("_$compiledBindUseRef("), "{output}");
    }
}

#[test]
fn preserves_custom_element_boolean_attributes() {
    let opening = parse_jsx_opening(
        "<x-item draggable={false} spellCheck={enabled} aria-expanded={false} />",
    );
    let mut stmts = Vec::new();
    emit_attrs_for(&mut stmts, &ident("el"), &opening);
    let out = normalize(&emit_stmts(stmts));
    assert!(!out.contains("draggable"), "{out}");
    assert!(out.contains("=== false"), "{out}");
    assert!(out.contains(r#""aria-expanded", "false""#), "{out}");
}

#[test]
fn writes_native_input_defaults_for_static_dynamic_and_spread_bindings() {
    let output = transform_module(
        r#"
export const Static = () => <div><input defaultValue="hello" /><input type="checkbox" defaultChecked /></div>;
export const Dynamic = props => <input defaultValue={props.text} defaultChecked={props.on} />;
export const Spread = props => <input {...props} defaultChecked={false} />;
"#,
    );
    let out = normalize(&output);
    assert!(out.contains("_$setProperty("), "{output}");
    assert!(out.contains("\"defaultValue\", \"hello\""), "{output}");
    assert!(out.contains("\"defaultChecked\", true"), "{output}");
    assert!(out.contains("\"defaultChecked\", false"), "{output}");
    assert_eq!(out.matches("_$setProperty(").count(), 5, "{output}");
    assert!(out.contains("_$compiledSpreadAttributes("), "{output}");
}

#[test]
fn keeps_quoted_live_input_value_separate_from_its_reset_default_in_vapor() {
    let opening = parse_jsx_opening(r#"<input value="controlled" defaultValue="reset" />"#);
    let mut stmts = Vec::new();
    emit_attrs_for(&mut stmts, &ident("el"), &opening);
    let out = normalize(&emit_stmts(stmts));
    assert!(out.contains(r#"el.value = "controlled""#), "{out}");
    assert!(out.contains(r#"_$setProperty(el, "defaultValue", "reset")"#), "{out}");
}
