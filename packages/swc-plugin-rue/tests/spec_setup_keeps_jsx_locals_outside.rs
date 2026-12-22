//! SWC 插件转换行为测试（spec_setup_keeps_jsx_locals_outside）
//!
//! 覆盖：含 JSX 的本地声明不应被搬进 useSetup，否则会把 render 期依赖冻结为首次值。
use swc_plugin_rue::apply_pre;

mod utils;

#[test]
fn keeps_jsx_locals_outside_use_setup() {
    let src = r##"
import { type FC, useState } from '@rue-js/rue'

const Comp: FC = () => {
  const [open, setOpen] = useState(false)
  const content = <>{open ? <span>open</span> : null}</>
  return <div onClick={() => setOpen(true)}>{content}</div>
}
"##;
    let (program, cm) = utils::parse(src, "test.tsx");
    let program = apply_pre(program);
    let out = utils::emit(program, cm);
    let normalized = utils::normalize(&utils::strip_marker(&out));

    assert!(normalized.contains("_$compiledSetup(\"useSetup:0:0\""), "{normalized}");
    assert!(normalized.contains("const [open, setOpen] = useState(false)"), "{normalized}");
    assert!(normalized.contains("return { open: open, setOpen: setOpen }"), "{normalized}");

    assert!(normalized.contains(&utils::normalize(
        r#"const content = <>{open ? <span>open</span> : null}</>;"#,
    )));

    let setup_destructure = normalized.find("const { open: open, setOpen: setOpen }").unwrap();
    let content = normalized.find("const content =").unwrap();
    assert!(content > setup_destructure, "{normalized}");
}

#[test]
fn distinguishes_hook_tuples_from_render_arrays() {
    for (result, expects_setup) in [
        ("[store.api!, <Holder />] as const", false),
        ("[<Holder />, api]", false),
        ("[<Holder />, <span />]", true),
        ("['label', <Holder />]", true),
        ("[`count: ${state.value}`, <Holder />]", true),
        ("[state.value && <span />, <Holder />]", true),
        ("[...api, <Holder />]", false),
        ("[]", false),
    ] {
        let src =
            format!("const render = () => {{ const state = useState(false); return {result}; }}");
        let (program, cm) = utils::parse(&src, "test.tsx");
        let out = utils::emit(apply_pre(program), cm);
        assert_eq!(out.contains("_$compiledSetup("), expects_setup, "{out}");
    }
}

#[test]
fn setup_does_not_move_reads_above_render_bindings() {
    let mut failures = Vec::new();
    for read in [
        "if (ready) store.api = { open };",
        "const api = { open };",
        "const api = { [open()]: true };",
        "const api = handlers[open()];",
        "const api = open?.();",
        "const api = open!();",
        "const api = ref(open());",
        "function run() { return open(); } const api = run();",
        "const api = ref(open);",
        "const api = reactive({ open });",
        "const api = (() => { return open(); })();",
        "store[open()] = true;",
        "const { api = open() } = store;",
    ] {
        let src = format!(
            "const View = () => {{
               const seed = ref(0);
               let cell = null;
               const open = () => cell;
               {read}
               return <div ref={{el => cell = el}} />;
             }}"
        );
        let (program, cm) = utils::parse(&src, "test.tsx");
        let out = utils::emit(apply_pre(program), cm);
        let setup = out.find("_$compiledSetup(").expect(&out);
        let binding = out.find("const open =").expect(&out);
        if setup > binding || out[..binding].contains("open") {
            failures.push(out);
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

#[test]
fn explicit_component_keeps_dynamic_array_setup() {
    let src = "const View: FC = () => { const state = ref(0); return [state.value, <span />]; }";
    let (program, cm) = utils::parse(src, "test.tsx");
    let out = utils::emit(apply_pre(program), cm);
    assert!(out.contains("_$compiledSetup("), "{out}");
}
