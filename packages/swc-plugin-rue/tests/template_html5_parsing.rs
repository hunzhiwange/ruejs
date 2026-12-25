//! SWC 静态模板 HTML5 表格与预格式化换行解析寻址安全测试
use std::process::Command;

use swc_plugin_rue::apply;

mod utils;

fn compile(src: &str) -> String {
    let (program, cm) = utils::parse(src, "TemplateHtml5Parsing.tsx");
    let program = apply(program);
    utils::strip_marker(&utils::emit(program, cm))
}

fn compact(src: &str) -> String {
    src.chars().filter(|ch| !ch.is_whitespace()).collect()
}

fn without_imports(src: &str) -> String {
    src.lines()
        .filter(|line| {
            let trimmed = line.trim_start();
            !trimmed.starts_with("import ") && !trimmed.starts_with("export ")
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn run_in_jsdom(compiled_code: &str, test_body: &str) {
    let executable = without_imports(compiled_code);
    let script = format!(
        r#"
const {{ JSDOM }} = require("jsdom");
const dom = new JSDOM("<!doctype html><body></body>");
global.document = dom.window.document;
const effects = [];
const _$template = (html) => {{
  let cached;
  return () => {{
    if (!cached) {{
      cached = document.createElement("template");
      cached.innerHTML = html;
    }}
    return cached;
  }};
}};
const ref = (initial) => ({{ value: initial }});
const _$compiledSetup = (_id, fn) => fn();
const _$compiledWithHookId = (_id, fn) => fn();
const useSetup = (fn) => fn();
const onCleanup = () => {{}};
const onOwnerCleanup = () => {{}};
const onScopeDispose = () => {{}};
const untrack = (fn) => fn();
const getCurrentInstance = () => null;
const getCurrentOwner = () => null;
const _$compiledMarkComponentRenderReactive = () => {{}};
const _$compiledCreateElement = (tag) => document.createElement(tag);
const _$createElement = (tag) => document.createElement(tag);
const _$compiledCreateTextNode = (value) => document.createTextNode(value);
const _$createTextNode = (value) => document.createTextNode(value);
const _$createTextWrapper = () => document.createTextNode("");
const _$settextContent = (node, value) => {{
  node.textContent = value == null || typeof value === "boolean" ? "" : String(value);
}};
const effect = (fn) => {{
  effects.push(fn);
  fn();
}};
const _$compiledCreateComment = (value) => document.createComment(value);
const _$createComment = (value) => document.createComment(value);
const _$compiledCreateDocumentFragment = () => document.createDocumentFragment();
const _$createDocumentFragment = () => document.createDocumentFragment();
const _$compiledAppendChild = (parent, child) => parent.appendChild(child);
const _$appendChild = (parent, child) => parent.appendChild(child);
const _$setAttribute = (node, name, value) => node.setAttribute(name, value);
const _$setClassName = (node, value) => {{ node.className = value ?? ""; }};
const _$compiledText = (node, read) => {{
  const run = () => {{
    const raw = read();
    node.textContent = raw == null || typeof raw === "boolean" ? "" : String(raw);
  }};
  effects.push(run);
  run();
}};
const _$compiledScalarText = _$compiledText;
const _$compiledRoot = (setup) => ({{
  __rue_compiled_mount(parent) {{
    const result = setup(parent);
    if (Array.isArray(result)) {{
      if (result[0] === result[1]) return result[0];
      const frag = document.createDocumentFragment();
      for (let n = result[0]; n; ) {{
        const next = n.nextSibling;
        frag.appendChild(n);
        if (n === result[1]) break;
        n = next;
      }}
      return frag;
    }}
    return result;
  }},
  dispose() {{}},
}});
const _$compiledStaticRoot = _$compiledRoot;
const _$compiledScalarRoot = _$compiledRoot;
const _$compiledScalarOwnedRoot = _$compiledRoot;
const _$compiledPropsGet = (props, key) => props[key];
const _$compiledPropsSnapshot = (props) => props;
const anchorState = new WeakMap();
const renderAnchor = (value, parent, anchor) => {{
  const prev = anchorState.get(anchor);
  if (prev) {{
    for (const node of prev) {{
      if (node.parentNode === parent) parent.removeChild(node);
    }}
  }}
  if (typeof value === "function") value = value();
  let result = value;
  if (result && typeof result.__rue_compiled_mount === "function") {{
    result = result.__rue_compiled_mount(parent);
  }}
  const nodes = result == null || typeof result === "boolean"
    ? []
    : result.nodeType === 11
      ? Array.from(result.childNodes)
      : result.nodeType
        ? [result]
        : [document.createTextNode(String(result))];
  for (const node of nodes) parent.insertBefore(node, anchor);
  anchorState.set(anchor, nodes);
}};
const _$mountCompiledSlotAt = (target, read) => {{
  const run = () => {{
    renderAnchor(read(), target.parent, target.before);
  }};
  effects.push(run);
  run();
}};
const watchEffect = (fn) => {{
  effects.push(fn);
  fn();
}};
const flushEffects = () => {{
  for (const run of [...effects]) run();
}};
const mountView = (handle) => {{
  const host = document.createElement("div");
  const root = handle.__rue_compiled_mount(host);
  if (root) host.appendChild(root);
  return host;
}};
{executable}
{test_body}
delete global.document;
"#
    );

    let result = Command::new("node")
        .args(["-e", &script])
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .output()
        .expect("run jsdom verification");
    assert!(
        result.status.success(),
        "jsdom verification failed\nstdout:\n{}\nstderr:\n{}\ngenerated:\n{}",
        String::from_utf8_lossy(&result.stdout),
        String::from_utf8_lossy(&result.stderr),
        compiled_code,
    );
}

#[test]
fn avoids_child_nodes_offset_mismatch_for_table_with_direct_tr_rows() {
    let src = r##"
import { ref } from '@rue-js/rue';

const SingleRow = () => {
  const cell = ref('only');
  return (
    <table>
      <tr><td>{cell.value}</td></tr>
    </table>
  );
};

const MultiRow = () => {
  const first = ref('r1');
  const second = ref('r2');
  return (
    <table>
      <tr><td>{first.value}</td></tr>
      <tr><td>{second.value}</td></tr>
    </table>
  );
};

const MixedTable = () => {
  const title = ref('Summary');
  const first = ref('a1');
  const second = ref('b2');
  return (
    <table>
      <caption>{title.value}</caption>
      <colgroup><col /></colgroup>
      <tr><td>{first.value}</td></tr>
      <tr><td>{second.value}</td></tr>
    </table>
  );
};

const FragmentRowsTable = () => {
  const first = ref('f1');
  const second = ref('f2');
  return (
    <table>
      <>
        <tr><td>{first.value}</td></tr>
        <tr><td>{second.value}</td></tr>
      </>
    </table>
  );
};

const NestedTable = () => {
  const first = ref('n1');
  const second = ref('n2');
  return (
    <section>
      <table>
        <tr><td>{first.value}</td></tr>
        <tr><td>{second.value}</td></tr>
      </table>
    </section>
  );
};

const InvalidTbodyAndRow = () => {
  const cell = ref('direct-td');
  const bad = ref('foster-div');
  return (
    <div>
      <table><tbody><td>{cell.value}</td></tbody></table>
      <table><tbody><tr><div>{bad.value}</div></tr></tbody></table>
    </div>
  );
};

const ValidTable = () => {
  const cell = ref('ok');
  return (
    <table>
      <thead><tr><th>H</th></tr></thead>
      <tbody><tr><td>{cell.value}</td></tr></tbody>
    </table>
  );
};
"##;

    let out = compile(src);
    let out_compact = compact(&out);

    assert!(
        !out_compact.contains("_$template(\"<table><tr>")
            && !out_compact.contains("_$template('<table><tr>"),
        "table with direct tr must not serialize into static innerHTML template: {out}"
    );
    assert!(
        !out_compact
            .contains("<caption><!--rue:text-hole:0--></caption><colgroup><col></colgroup><tr>"),
        "table with caption/colgroup + direct tr must not serialize into static innerHTML template: {out}"
    );
    assert!(
        out_compact.contains("<table><thead><tr><th>H</th></tr></thead><tbody><tr><td>"),
        "valid table with explicit thead/tbody should remain a static template: {out}"
    );

    run_in_jsdom(
        &out,
        r#"
const single = mountView(SingleRow());
const singleTds = Array.from(single.querySelectorAll("td")).map(el => el.textContent);
if (JSON.stringify(singleTds) !== JSON.stringify(["only"])) {
  throw new Error("SingleRow mismatch: " + single.innerHTML);
}
if (single.querySelector("table").firstElementChild.tagName !== "TR") {
  throw new Error("SingleRow should keep direct TR without synthetic TBODY: " + single.innerHTML);
}

const multi = mountView(MultiRow());
const multiTds = Array.from(multi.querySelectorAll("td")).map(el => el.textContent);
if (JSON.stringify(multiTds) !== JSON.stringify(["r1", "r2"])) {
  throw new Error("MultiRow mismatch: " + multi.innerHTML);
}
const multiChildren = Array.from(multi.querySelector("table").children).map(el => el.tagName);
if (JSON.stringify(multiChildren) !== JSON.stringify(["TR", "TR"])) {
  throw new Error("MultiRow direct children mismatch: " + multi.innerHTML);
}

const mixed = mountView(MixedTable());
const mixedTable = mixed.querySelector("table");
const mixedTags = Array.from(mixedTable.children).map(el => el.tagName);
if (JSON.stringify(mixedTags) !== JSON.stringify(["CAPTION", "COLGROUP", "TR", "TR"])) {
  throw new Error("MixedTable direct children mismatch: " + mixed.innerHTML);
}
if (mixedTable.querySelector("caption").textContent !== "Summary") {
  throw new Error("MixedTable caption mismatch: " + mixed.innerHTML);
}
const mixedTds = Array.from(mixedTable.querySelectorAll("td")).map(el => el.textContent);
if (JSON.stringify(mixedTds) !== JSON.stringify(["a1", "b2"])) {
  throw new Error("MixedTable cells mismatch: " + mixed.innerHTML);
}

const frag = mountView(FragmentRowsTable());
const fragTds = Array.from(frag.querySelectorAll("td")).map(el => el.textContent);
if (JSON.stringify(fragTds) !== JSON.stringify(["f1", "f2"])) {
  throw new Error("FragmentRowsTable mismatch: " + frag.innerHTML);
}

const nested = mountView(NestedTable());
const nestedTds = Array.from(nested.querySelectorAll("td")).map(el => el.textContent);
if (JSON.stringify(nestedTds) !== JSON.stringify(["n1", "n2"])) {
  throw new Error("NestedTable mismatch: " + nested.innerHTML);
}

const invalid = mountView(InvalidTbodyAndRow());
if (invalid.querySelector("td").textContent !== "direct-td") {
  throw new Error("InvalidTbody td mismatch: " + invalid.innerHTML);
}
if (invalid.querySelector("tr > div").textContent !== "foster-div") {
  throw new Error("InvalidRow div mismatch: " + invalid.innerHTML);
}

const valid = mountView(ValidTable());
if (valid.querySelector("tbody td").textContent !== "ok") {
  throw new Error("ValidTable mismatch: " + valid.innerHTML);
}
"#,
    );
}

#[test]
fn preserves_leading_newline_and_node_indices_inside_pre_and_textarea() {
    let src = r##"
import { ref } from '@rue-js/rue';

const PreLeadingNewline = () => {
  const code = ref('const x = 1;');
  return <pre>{"\n"}{code.value}</pre>;
};

const PreLeadingNewlineText = () => {
  const code = ref('const y = 2;');
  return <pre>{"\nhello "}{code.value}</pre>;
};

const PreLeadingCrlf = () => {
  const code = ref('crlf');
  return <pre>{"\r\n"}{code.value}</pre>;
};

const PreLeadingNewlineWithElement = () => {
  const code = ref('inside-span');
  return <pre>{"\n"}<span>{code.value}</span></pre>;
};

const PreNestedInDiv = () => {
  const code = ref('nested');
  return <div><pre>{"\n"}{code.value}</pre></div>;
};

const PreAdjacentStaticText = () => {
  const code = ref('tail');
  return <pre>{"prefix "}{"mid "}{code.value}</pre>;
};

const TextareaLeadingNewline = () => {
  const code = ref('line2');
  return <textarea>{"\n"}{code.value}</textarea>;
};

const TextareaLeadingNewlineText = () => {
  const code = ref('world');
  return <textarea>{"\nhello "}{code.value}</textarea>;
};

const TextareaNestedInDiv = () => {
  const code = ref('nested-ta');
  return <div><textarea>{"\n"}{code.value}</textarea></div>;
};
"##;

    let out = compile(src);
    let out_compact = compact(&out);

    assert!(
        !out.contains("_$template(\"<pre>\\n") && !out.contains("_$template('<pre>\\n"),
        "pre with leading newline must not emit unsafe innerHTML template: {out}"
    );
    assert!(
        !out_compact.contains("_$template(\"<textarea")
            && !out_compact.contains("_$template('<textarea"),
        "textarea must never serialize into innerHTML template: {out}"
    );

    run_in_jsdom(
        &out,
        r#"
const pre1 = mountView(PreLeadingNewline()).querySelector("pre");
if (pre1.textContent !== "\nconst x = 1;") {
  throw new Error("PreLeadingNewline mismatch: " + JSON.stringify(pre1.textContent));
}

const pre2 = mountView(PreLeadingNewlineText()).querySelector("pre");
if (pre2.textContent !== "\nhello const y = 2;") {
  throw new Error("PreLeadingNewlineText mismatch: " + JSON.stringify(pre2.textContent));
}

const pre3 = mountView(PreLeadingCrlf()).querySelector("pre");
if (pre3.textContent !== "\r\ncrlf") {
  throw new Error("PreLeadingCrlf mismatch: " + JSON.stringify(pre3.textContent));
}

const pre4 = mountView(PreLeadingNewlineWithElement()).querySelector("pre");
if (pre4.textContent !== "\ninside-span" || pre4.querySelector("span").textContent !== "inside-span") {
  throw new Error("PreLeadingNewlineWithElement mismatch: " + JSON.stringify(pre4.innerHTML));
}

const pre5 = mountView(PreNestedInDiv()).querySelector("pre");
if (pre5.textContent !== "\nnested") {
  throw new Error("PreNestedInDiv mismatch: " + JSON.stringify(pre5.textContent));
}

const pre6 = mountView(PreAdjacentStaticText()).querySelector("pre");
if (pre6.textContent !== "prefix mid tail") {
  throw new Error("PreAdjacentStaticText mismatch: " + JSON.stringify(pre6.textContent));
}

const ta1 = mountView(TextareaLeadingNewline()).querySelector("textarea");
if (ta1.textContent !== "\nline2") {
  throw new Error("TextareaLeadingNewline mismatch: " + JSON.stringify(ta1.textContent));
}

const ta2 = mountView(TextareaLeadingNewlineText()).querySelector("textarea");
if (ta2.textContent !== "\nhello world") {
  throw new Error("TextareaLeadingNewlineText mismatch: " + JSON.stringify(ta2.textContent));
}

const ta3 = mountView(TextareaNestedInDiv()).querySelector("textarea");
if (ta3.textContent !== "\nnested-ta") {
  throw new Error("TextareaNestedInDiv mismatch: " + JSON.stringify(ta3.textContent));
}
"#,
    );
}
