//! Fragment ref 委托事件宿主形参与 JSX 属性名归一化测试
use swc_plugin_rue::apply;
mod utils;

fn compile(src: &str, name: &str) -> String {
    let (program, cm) = utils::parse(src, &format!("{name}.tsx"));
    let program = apply(program);
    utils::strip_marker(&utils::emit(program, cm))
}

#[test]
fn binds_parent_context_param_for_delegated_events_inside_fragment_ref() {
    let root_out = compile(
        r#"
import { Fragment, ref, useRef } from '@rue-js/rue';

export function RootExample() {
  const count = ref(0);
  const nodes = useRef(null);
  return (
    <Fragment ref={nodes}>
      <button onClick={() => count.value++}>Inc</button>
    </Fragment>
  );
}
"#,
        "fragment-ref-root-delegate",
    );
    let root_norm = utils::normalize(&root_out);
    assert!(
        root_norm
            .contains(&utils::normalize("_$compiledFragmentRef(nodes, (__rue_parent_context)=>{")),
        "root Fragment ref render closure must bind __rue_parent_context param:\n{root_out}"
    );
    assert!(
        root_norm.contains(&utils::normalize("__rue_parent_context.appendChild(")),
        "root Fragment ref render closure must append children into __rue_parent_context:\n{root_out}"
    );
    assert!(
        root_norm.contains(&utils::normalize("_$compiledDelegateEvent(__rue_parent_context,")),
        "delegated event inside root Fragment ref must pass __rue_parent_context:\n{root_out}"
    );

    let nested_out = compile(
        r#"
import { Fragment, ref, useRef } from '@rue-js/rue';

export function NestedExample() {
  const count = ref(0);
  const nodes = useRef(null);
  return (
    <div>
      <Fragment ref={nodes}>
        <button onClick={() => count.value++}>Inc</button>
      </Fragment>
    </div>
  );
}
"#,
        "fragment-ref-nested-delegate",
    );
    let nested_norm = utils::normalize(&nested_out);
    assert!(
        nested_norm
            .contains(&utils::normalize("_$compiledFragmentRef(nodes, (__rue_parent_context)=>{")),
        "nested Fragment ref render closure must bind __rue_parent_context param:\n{nested_out}"
    );
    assert!(
        nested_norm
            .contains(&utils::normalize("_$createElement(\"button\", __rue_parent_context)"))
            || nested_norm
                .contains(&utils::normalize("_$compiledDelegateEvent(__rue_parent_context,")),
        "nested Fragment ref children must use the Fragment host __rue_parent_context:\n{nested_out}"
    );
    assert!(
        !nested_norm.contains("__slot"),
        "nested Fragment ref render closure must not use an unrelated slot param:\n{nested_out}"
    );

    let branch_out = compile(
        r#"
import { Fragment, ref, useRef } from '@rue-js/rue';

export function BranchExample() {
  const show = ref(true);
  const count = ref(0);
  const nodes = useRef(null);
  return show.value ? (
    <Fragment ref={nodes}>
      <button onClick={() => count.value++}>Inc</button>
    </Fragment>
  ) : null;
}
"#,
        "fragment-ref-branch-delegate",
    );
    let branch_norm = utils::normalize(&branch_out);
    assert!(
        branch_norm
            .contains(&utils::normalize("_$compiledFragmentRef(nodes, (__rue_parent_context)=>{")),
        "conditional Fragment ref render closure must bind __rue_parent_context param:\n{branch_out}"
    );
    assert!(
        branch_norm.contains(&utils::normalize("_$compiledDelegateEvent(__rue_parent_context,")),
        "delegated event inside conditional Fragment ref must pass __rue_parent_context:\n{branch_out}"
    );

    let nested_fragment_out = compile(
        r#"
import { Fragment, ref, useRef } from '@rue-js/rue';

export function NestedFragmentExample() {
  const count = ref(0);
  const outer = useRef(null);
  const inner = useRef(null);
  return (
    <Fragment ref={outer}>
      <Fragment ref={inner}>
        <button onClick={() => count.value++}>Inc</button>
      </Fragment>
    </Fragment>
  );
}
"#,
        "fragment-ref-nested-fragment-delegate",
    );
    let nested_fragment_norm = utils::normalize(&nested_fragment_out);
    assert!(
        nested_fragment_norm
            .contains(&utils::normalize("_$compiledFragmentRef(outer, (__rue_parent_context)=>{")),
        "outer Fragment ref render closure must bind __rue_parent_context param:\n{nested_fragment_out}"
    );
    assert!(
        nested_fragment_norm
            .contains(&utils::normalize("_$compiledFragmentRef(inner, (__rue_parent_context)=>{")),
        "inner Fragment ref render closure must bind __rue_parent_context param:\n{nested_fragment_out}"
    );
    assert!(
        nested_fragment_norm
            .contains(&utils::normalize("_$compiledDelegateEvent(__rue_parent_context,")),
        "delegated event inside nested Fragment ref must pass __rue_parent_context:\n{nested_fragment_out}"
    );
}

#[test]
fn normalizes_html_for_and_hyphenated_jsx_attr_names_in_compiled_bindings() {
    let dynamic_out = compile(
        r#"
import { ref } from '@rue-js/rue';

export function DynamicAttrs() {
  const id = ref('email');
  const charset = ref('utf-8');
  const equiv = ref('refresh');
  return (
    <div>
      <label htmlFor={id.value}>Email</label>
      <form acceptCharset={charset.value} />
      <meta httpEquiv={equiv.value} />
    </div>
  );
}
"#,
        "dynamic-attr-names",
    );
    let dynamic_norm = utils::normalize(&dynamic_out);
    assert!(
        dynamic_norm.contains(&utils::normalize("setAttribute(\"for\",")),
        "dynamic htmlFor must emit setAttribute(\"for\", ...):\n{dynamic_out}"
    );
    assert!(
        dynamic_norm.contains(&utils::normalize("removeAttribute(\"for\")")),
        "dynamic htmlFor must emit removeAttribute(\"for\"):\n{dynamic_out}"
    );
    assert!(
        dynamic_norm.contains(&utils::normalize("setAttribute(\"accept-charset\",")),
        "dynamic acceptCharset must emit setAttribute(\"accept-charset\", ...):\n{dynamic_out}"
    );
    assert!(
        dynamic_norm.contains(&utils::normalize("removeAttribute(\"accept-charset\")")),
        "dynamic acceptCharset must emit removeAttribute(\"accept-charset\"):\n{dynamic_out}"
    );
    assert!(
        dynamic_norm.contains(&utils::normalize("setAttribute(\"http-equiv\",")),
        "dynamic httpEquiv must emit setAttribute(\"http-equiv\", ...):\n{dynamic_out}"
    );
    assert!(
        dynamic_norm.contains(&utils::normalize("removeAttribute(\"http-equiv\")")),
        "dynamic httpEquiv must emit removeAttribute(\"http-equiv\"):\n{dynamic_out}"
    );
    assert!(!dynamic_out.contains("\"htmlFor\""), "must not emit raw htmlFor:\n{dynamic_out}");
    assert!(
        !dynamic_out.contains("\"acceptCharset\""),
        "must not emit raw acceptCharset:\n{dynamic_out}"
    );
    assert!(!dynamic_out.contains("\"httpEquiv\""), "must not emit raw httpEquiv:\n{dynamic_out}");

    let static_direct_out = compile(
        r#"
import { ref } from '@rue-js/rue';

export function StaticDirectAttrs(props: Record<string, unknown>) {
  const dynFor = ref('dyn');
  return (
    <div>
      <label {...props} htmlFor="email" />
      <label {...{ htmlFor: "username", acceptCharset: "utf-8", httpEquiv: "refresh" }} />
      <label htmlFor="bio" dangerouslySetInnerHTML={{ __html: "Bio" }} />
      <label htmlFor={dynFor.value} dangerouslySetInnerHTML={{ __html: "Dyn" }} />
      <form acceptCharset="utf-8" dangerouslySetInnerHTML={{ __html: "" }} />
      <meta httpEquiv="refresh" dangerouslySetInnerHTML={{ __html: "" }} />
    </div>
  );
}
"#,
        "static-direct-attr-names",
    );
    let static_direct_norm = utils::normalize(&static_direct_out);
    assert!(
        static_direct_norm.contains(&utils::normalize("setAttribute(\"for\", \"email\")")),
        "direct static htmlFor must emit setAttribute(\"for\", \"email\"):\n{static_direct_out}"
    );
    assert!(
        static_direct_norm.contains(&utils::normalize("setAttribute(\"for\", \"username\")")),
        "direct static expr htmlFor must emit setAttribute(\"for\", \"username\"):\n{static_direct_out}"
    );
    assert!(
        static_direct_norm
            .contains(&utils::normalize("setAttribute(\"accept-charset\", \"utf-8\")")),
        "direct static acceptCharset must emit setAttribute(\"accept-charset\", \"utf-8\"):\n{static_direct_out}"
    );
    assert!(
        static_direct_norm.contains(&utils::normalize("setAttribute(\"http-equiv\", \"refresh\")")),
        "direct static httpEquiv must emit setAttribute(\"http-equiv\", \"refresh\"):\n{static_direct_out}"
    );
    assert!(
        static_direct_norm.contains("_$setAttribute(")
            && static_direct_norm.contains(&utils::normalize("\"for\", \"bio\""))
            && static_direct_norm.contains(&utils::normalize("\"for\", String((dynFor.value))"))
            && static_direct_norm.contains(&utils::normalize("\"accept-charset\", \"utf-8\""))
            && static_direct_norm.contains(&utils::normalize("\"http-equiv\", \"refresh\"")),
        "fallback static/dynamic attrs must normalize htmlFor/acceptCharset/httpEquiv:\n{static_direct_out}"
    );
    assert!(
        !static_direct_out.contains("setAttribute(\"htmlFor\""),
        "must not call setAttribute with htmlFor:\n{static_direct_out}"
    );
    assert!(
        !static_direct_out.contains("setAttribute(\"acceptCharset\""),
        "must not call setAttribute with acceptCharset:\n{static_direct_out}"
    );
    assert!(
        !static_direct_out.contains("setAttribute(\"httpEquiv\""),
        "must not call setAttribute with httpEquiv:\n{static_direct_out}"
    );
}
