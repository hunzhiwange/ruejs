//! SWC 组件纯剩余参数解构与字符串键成员代码生成测试
use std::sync::Arc;
use swc_core::common::{FileName, SourceMap};
use swc_ecma_parser::{Parser, StringInput, Syntax};
use swc_plugin_rue::apply_compiled;

mod utils;

fn compile(src: &str) -> String {
    let (program, cm) = utils::parse(src, "ComponentParamDestructure.tsx");
    let program = apply_compiled(program);
    utils::strip_marker(&utils::emit(program, cm))
}

fn compact(src: &str) -> String {
    src.chars().filter(|ch| !ch.is_whitespace()).collect()
}

fn assert_valid_js(code: &str) {
    let cm = Arc::new(SourceMap::default());
    let fm = cm.new_source_file(FileName::Custom("emitted.js".into()).into(), code.to_string());
    let mut parser = Parser::new(Syntax::Es(Default::default()), StringInput::from(&*fm), None);
    parser
        .parse_program()
        .unwrap_or_else(|err| panic!("emitted JS is invalid: {err:?}\n---\n{code}"));
}

#[test]
fn rewrites_param_when_component_only_destructures_rest_props() {
    let src = r##"
export function PassThroughDiv({ ...rest }) {
  return <div {...rest} />;
}

export const PassThroughSpan = ({ ...rest }) => <span {...rest} />;

export const PassThroughSection = ({ ...rest }) => {
  return <section {...rest} />;
};

export default function ({ ...rest }) {
  return <article {...rest} />;
}
"##;

    let out = compile(src);
    assert_valid_js(&out);
    let out_compact = compact(&out);

    assert!(out_compact.contains("functionPassThroughDiv(__rue_props,"), "{out}");
    assert!(out_compact.contains("PassThroughSpan=(__rue_props,"), "{out}");
    assert!(out_compact.contains("PassThroughSection=(__rue_props,"), "{out}");
    assert!(out_compact.contains("exportdefaultfunction(__rue_props,"), "{out}");
    assert!(!out_compact.contains("({...rest}"), "{out}");
    assert!(
        out_compact.contains("_$compiledOmitProps(_$compiledPropsSnapshot(__rue_props),[])")
            || out_compact.contains("_$compiledOmitProps(__rue_props,[])"),
        "{out}"
    );
    assert!(out_compact.contains("_$compiledOmitProps(_$rueNextProps,[])"), "{out}");
}

#[test]
fn emits_computed_bracket_member_access_for_non_identifier_prop_keys() {
    let src = r##"
export function AccessibleBadge({
  'aria-label': label,
  'data-testid': testId,
  'foo bar': fooBar,
  '0': zero,
  class: className,
  'default': fallback,
  title,
}) {
  return (
    <button aria-label={label} data-testid={testId} className={className} title={title}>
      {fooBar}-{zero}-{fallback}
    </button>
  );
}

export const AccessibleCard = ({
  'aria-label': label,
  'data-id': dataId,
  'foo bar': fooBar,
  '0': zero,
  'for': htmlFor,
  title,
}) => (
  <label aria-label={label} data-id={dataId} htmlFor={htmlFor} title={title}>
    {fooBar}-{zero}
  </label>
);
"##;

    let out = compile(src);
    assert_valid_js(&out);
    let out_compact = compact(&out);

    for key in ["aria-label", "data-testid", "data-id", "foo bar", "0", "class", "default", "for"] {
        let init_bracket = compact(&format!("__rue_props[\"{key}\"]"));
        let init_props_get = compact(&format!("_$compiledPropsGet(__rue_props,\"{key}\")"));
        let next_bracket = compact(&format!("_$rueNextProps[\"{key}\"]"));
        assert!(
            out_compact.contains(&init_bracket) || out_compact.contains(&init_props_get),
            "expected init read `{init_bracket}` or `{init_props_get}` in:\n{out}"
        );
        assert!(
            out_compact.contains(&next_bracket),
            "expected computed updater read `{next_bracket}` in:\n{out}"
        );
    }

    assert!(!out.contains("__rue_props.aria-label"), "{out}");
    assert!(!out.contains("_$rueNextProps.aria-label"), "{out}");
    assert!(!out.contains("__rue_props.data-testid"), "{out}");
    assert!(!out.contains("_$rueNextProps.data-testid"), "{out}");
    assert!(!out.contains("__rue_props.data-id"), "{out}");
    assert!(!out.contains("_$rueNextProps.data-id"), "{out}");
    assert!(!out.contains("__rue_props.foo bar"), "{out}");
    assert!(!out.contains("_$rueNextProps.foo bar"), "{out}");
    assert!(!out.contains("__rue_props.0"), "{out}");
    assert!(!out.contains("_$rueNextProps.0"), "{out}");
    assert!(!out.contains("__rue_props.class"), "{out}");
    assert!(!out.contains("_$rueNextProps.class"), "{out}");
    assert!(!out.contains("__rue_props.default"), "{out}");
    assert!(!out.contains("_$rueNextProps.default"), "{out}");
    assert!(!out.contains("__rue_props.for"), "{out}");
    assert!(!out.contains("_$rueNextProps.for"), "{out}");

    assert!(
        out_compact.contains("_$compiledPropsGet(__rue_props,\"title\")")
            || out_compact.contains("__rue_props.title"),
        "{out}"
    );
    assert!(out_compact.contains("_$rueNextProps.title"), "{out}");
}

#[test]
fn shares_client_defaults_per_binding_in_parameter_scope() {
    let out = compile(
        r#"
export function View({ seed, value: item = make(seed), other = derive(item) }) {
  const inner = (item) => ({ item });
  return <p>{item.id}:{({ item }).item.id}:{other}:{inner(7).item}</p>;
}
"#,
    );
    assert_valid_js(&out);
    let code = compact(&out);
    assert_eq!(code.matches("make(").count(), 1, "{out}");
    assert_eq!(code.matches("derive(").count(), 1, "{out}");
    assert!(!code.contains("derive(item)"), "{out}");
}
