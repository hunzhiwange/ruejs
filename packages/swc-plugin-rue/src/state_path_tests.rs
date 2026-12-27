use std::sync::Arc;

use swc_core::common::{FileName, SourceMap};
use swc_core::ecma::ast::Program;
use swc_core::ecma::codegen::{Emitter, text_writer::JsWriter};
use swc_ecma_parser::{Parser, StringInput, Syntax, TsSyntax};

fn transform_module(src: &str) -> String {
    transform_with(src, crate::apply_compiled)
}

fn transform_with(src: &str, transform: fn(Program) -> Program) -> String {
    let cm = Arc::new(SourceMap::default());
    let fm = cm.new_source_file(
        FileName::Custom("compiled-component-regions-test.tsx".into()).into(),
        src.to_string(),
    );
    let mut parser = Parser::new(
        Syntax::Typescript(TsSyntax { tsx: true, ..Default::default() }),
        StringInput::from(&*fm),
        None,
    );
    let program = Program::Module(parser.parse_module().expect("parse module"));
    let program = transform(program);
    let mut buf = Vec::new();
    let mut emitter = Emitter {
        cfg: Default::default(),
        comments: None,
        cm: cm.clone(),
        wr: JsWriter::new(cm, "\n", &mut buf, None),
    };
    emitter.emit_program(&program).expect("emit transformed module");
    String::from_utf8(buf).expect("utf8")
}

#[test]
fn state_path_static_numeric_optional_and_reuse() {
    let output = transform_module(
        r#"
import { useState } from '@rue-js/rue';
export function View() {
  const [state, setState] = useState({ user: { name: 'one' }, rows: [{ title: 'row' }] });
  return <div><span>{state.user.name}</span><strong>{state.user.name}</strong><b>{state.rows[0].title}</b><u>{state.rows["0"].title}</u><i>{state.user?.name}</i></div>;
}
"#,
    );
    assert!(output.contains("_$compiledReadPath("), "{output}");
    assert_eq!(output.matches("_$compiledPath(").count(), 3, "{output}");
    assert!(!output.contains(".get().user"), "{output}");
    assert!(!output.contains(".get().rows"), "{output}");
    assert!(output.contains("internal/reactive"), "{output}");
}

#[test]
fn state_path_preserves_shadowing_and_snapshot_aliases() {
    let output = transform_module(
        r#"
import { useState } from '@rue-js/rue';
export function View() {
  const [state] = useState({ user: { name: 'one' } });
  let alias = state;
  alias = { user: { name: 'other' } };
  const read = (state) => state.user.name;
  return <div>{state.user.name}{read(alias)}</div>;
}
"#,
    );
    assert!(output.contains("_$compiledReadPath("), "{output}");
    assert!(output.contains("state.user.name"), "{output}");
    assert!(!output.contains("_$compiledReadPath(alias"), "{output}");
}

#[test]
fn state_path_preserves_method_receivers_and_write_targets() {
    let output = transform_module(
        r#"
import { useState } from '@rue-js/rue';
export function View() {
  const [state] = useState({ user: { name: 'one' }, rows: [] });
  const change = () => { state.user.name = 'two'; state.rows.push(1); state.user.name?.toString(); delete state.user.name; };
  return <div onClick={change}>{state.user.name}</div>;
}
"#,
    );
    assert!(output.contains("_$compiledReadPath("), "{output}");
    assert!(output.contains("_$compiledStateMember"), "{output}");
    assert!(output.contains("_$compiledStateMutator"), "{output}");
    assert!(output.contains("_$compiledStateDelete"), "{output}");
}

#[test]
fn state_path_mutations_use_tracked_references() {
    let output = transform_module(
        r#"
import { useState } from '@rue-js/rue';
export function View() {
 const [state] = useState({ n: 1, rows: [1, 2] });
 const change = (key) => { state.n = 2; state[key()] += 3; state.n++; --state.n; delete state.n; state.rows.push(3); state.rows.splice(0, 1); state.rows.sort(); };
 return <p onClick={change}>{state.n}</p>;
}"#,
    );
    assert!(output.contains("_$compiledStateMember"), "{output}");
    assert!(!output.contains(".get().n ="), "{output}");
    assert!(output.contains("_$compiledStateDelete"), "{output}");
    assert!(output.contains("_$compiledStateMutator"), "{output}");
}

#[test]
fn state_path_rejects_escapes_with_source_positions() {
    for operation in [
        "unknown(state)",
        "Object.defineProperty(state, 'x', { value: 1 })",
        "const { rows } = state; rows[0] = 1",
        "const { rows } = state; [rows[0]] = [1]",
        "[state] = [{}]",
        "state.rows[method](1)",
        "state.rows?.[method](1)",
        "const { rows } = state; rows?.push(1)",
        "(state.rows[method])(1)",
    ] {
        let output = transform_module(&format!(
            "import {{ useState }} from '@rue-js/rue'; export function View() {{ const [state] = useState({{ rows: [] }}); const change = () => {{ {operation}; }}; return <p onClick={{change}}>{{state.rows.length}}</p>; }}"
        ));
        assert!(output.contains("state-escape"), "{operation}: {output}");
        assert!(output.contains("start"), "{output}");
    }
}

#[test]
fn list_source_and_exact_reads_share_optional_path_descriptor() {
    let output = transform_module(
        r#"
import { useState } from '@rue-js/rue';
export function View() {
  const [state] = useState({ group: { rows: [{ id: 1 }] } });
  return <div title={state.group?.rows}>{(state.group?.rows).map(row => <b key={row.id}>{row.id}</b>)}</div>;
}"#,
    );
    let descriptor = output
        .lines()
        .find_map(|line| line.strip_prefix("const ")?.strip_suffix(" = _$compiledPath(["))
        .expect(&output);
    let read = format!("_$compiledReadPath(_$state, {descriptor}");
    assert!(output.contains(&format!("{read}, true) || []")), "{output}");
    assert!(output.contains(&format!("{read});")), "{output}");
    assert_eq!(output.matches("_$compiledReadPath(").count(), 2, "{output}");
    assert_eq!(output.matches("_$compiledPath(").count(), 1, "{output}");
}

#[test]
fn dynamic_indices_keep_key_evaluation_at_the_member() {
    let output = transform_module(
        r#"
import { useState } from '@rue-js/rue';
export function View() {
 const [state] = useState({ items: ['A'], sibling: 'x' });
 const i = 0, index = () => 0;
 return <p>{state.items[i]}{state.items[index()]}{state.items?.[index()]}{state.sibling}</p>;
}"#,
    );
    assert!(output.contains("\"items\",\n    \"0\""), "{output}");
    assert!(!output.contains("[i]"), "{output}");
    assert!(output.contains(", true)[index()]"), "{output}");
    assert!(output.contains(", true)?.[index()]"), "{output}");
    assert_eq!(output.matches("index()").count(), 2, "{output}");
    assert_eq!(output.matches(", true)").count(), 2, "{output}");
}

#[test]
fn enumeration_and_membership_track_the_container() {
    let output = transform_module(
        r#"
import { useState } from '@rue-js/rue';
export function View() {
 const [state] = useState({ info: {flag: 1} });
 const local = (Object) => Object.keys(state.info);
 return <p>{Object.keys(state.info).length}{'flag' in state.info}{state.info.flag}{local}</p>;
}"#,
    );
    assert!(!output.contains("state-escape"), "{output}");
    assert_eq!(output.matches(", true)").count(), 2, "{output}");
    assert!(
        output
            .lines()
            .any(|s| s.contains("Object.keys(_$compiledReadPath(") && s.contains(", true)")),
        "{output}"
    );
    assert!(
        output
            .lines()
            .any(|s| s.contains("Object.keys(_$compiledReadPath(") && !s.contains(", true)")),
        "{output}"
    );
    assert!(
        output.lines().any(|s| s.contains(" in _$compiledReadPath(") && s.contains(", true)")),
        "{output}"
    );
}

#[test]
fn imported_object_keys_leaves_state_reads_exact() {
    let output = transform_module(
        r#"
import { useState } from '@rue-js/rue';
import Object from './enumerator';
export function View() {
 const [state] = useState({ info: {} });
 return <p>{Object.keys(state.info).length}</p>;
}"#,
    );
    assert!(output.contains("Object.keys(_$compiledReadPath("), "{output}");
    assert!(!output.contains(", true)"), "{output}");
}

#[test]
fn indexed_reads_preserve_optional_boundaries_and_static_controls() {
    let output = transform_module(
        r#"
import { useState } from '@rue-js/rue';
export function View() {
 const [state] = useState({ rows: [], info: null, value: {value: 1} });
 const pick = () => 0;
 const formatted = () => state.rows.join('-');
 return <p>{state.info?.rows[pick()]}{state?.info[pick()]}{state.value.value}{state[1e-7]}{formatted()}</p>;
}"#,
    );
    assert!(output.contains(", true)?.rows[pick()]"), "{output}");
    assert!(output.contains(", true)?.info[pick()]"), "{output}");
    assert_eq!(output.matches("pick()").count(), 2, "{output}");
    assert!(output.contains(".rows.join("), "{output}");
    assert!(output.contains("\"value\",\n    \"value\""), "{output}");
    assert!(
        output.contains("1e-7") || output.contains("1e-07") || output.contains("0.0000001"),
        "{output}"
    );
}

#[test]
fn bracketed_and_custom_mutators_capture_the_method_before_arguments() {
    let output = transform_module(
        r#"
import {useState} from '@rue-js/rue';
export function View() {
 const [state] = useState({items: ['A'], tool: {reverse(s){return s+'!'}}});
 const change = () => {state.items['push'](next()); state.tool.reverse('yes')};
 const local = (state) => state.items['push'](next());
 return <p onClick={change}>{state.items.length}{local}</p>;
}"#,
    );
    assert!(!output.contains("state-escape"), "{output}");
    assert_eq!(output.matches("_$compiledStateMutator(").count(), 2, "{output}");
    assert!(output.contains(r#""push")(next())"#), "{output}");
    assert!(output.contains(r#""reverse")("#), "{output}");
    assert!(output.contains("state.items["), "{output}");
}

fn assert_reparses(output: &str) {
    let cm = SourceMap::default();
    let file = cm.new_source_file(FileName::Anon.into(), output.to_owned());
    let mut parser = Parser::new(Syntax::Es(Default::default()), StringInput::from(&*file), None);
    parser.parse_module().expect(output);
    assert!(parser.take_errors().is_empty(), "{output}");
}

#[test]
fn wrapped_member_assignments_preserve_references_and_evaluation() {
    // Round 6 K11–K20, K27–K30
    let src = r#"
import {useState} from '@rue-js/rue';
export function View() {
 const [s] = useState({record:{n:1}, other:{n:2}});
 const change = () => {
   s.record.n = 2;
   (s.record.n) = 2;
   (s.record.n) += 1;
   (s.record.n)++;
   s.record!.n = 2;
   (s.record as {n:number}).n = 2;
   (s.record.n as number) = 2;
   (s.record.n) &&= rhs();
   (s.record.n) ??= fallback();
   return ((s.record[key()] as number) = s.other.n++);
 };
 const shadow = (s) => { (s.record.n) = 3; };
 return <p onClick={change}>{s.record.n}{shadow}</p>;
}"#;
    for transform in [crate::apply_compiled, crate::apply_server, crate::apply_hydrate] {
        let output = transform_with(src, transform);
        assert_eq!(output.matches(r#"("n").value = 2"#).count(), 5, "{output}");
        assert!(output.contains(r#"("n").value += 1"#), "{output}");
        assert!(output.contains(r#"("n").value++"#), "{output}");
        assert!(output.contains(r#"("n").value &&= rhs()"#), "{output}");
        assert!(output.contains(r#"("n").value ??= fallback()"#), "{output}");
        assert!(output.contains("(key()).value = _$compiledStateMember("), "{output}");
        assert_eq!(output.matches("key()").count(), 1, "{output}");
        assert_eq!(output.matches(r#"("other"))("n").value++"#).count(), 1, "{output}");
        assert!(output.contains("(s.record.n) = 3"), "{output}");
        assert_reparses(&output);
    }
}

#[test]
fn wrapped_optional_chain_is_not_a_member_write_target() {
    let cm = SourceMap::default();
    let file = cm.new_source_file(FileName::Anon.into(), "(s.record?.n as number)".to_owned());
    let mut parser =
        Parser::new(Syntax::Typescript(Default::default()), StringInput::from(&*file), None);
    let expr = parser.parse_expr().expect("parse optional chain");
    assert!(
        crate::state_path::member_write_target(&expr, &|_| Some(crate::emit::ident("s"))).is_none()
    );
}

#[test]
fn destructuring_member_targets_preserve_defaults_keys_and_locals() {
    let output = transform_module(
        r#"
import {useState} from '@rue-js/rue';
export function View() {
 const [state] = useState({n:'A', key:'n', fallback:'B'});
 const change = (source, local) => ([local.x, {[state.key]: state[next()] = state.fallback}, ...state.rest] = source);
 const shadow = (state, source) => ([state.n] = source);
 return <p onClick={change}>{state.n}{shadow}</p>;
}"#,
    );
    assert_reparses(&output);
    assert!(!output.contains("state-escape"), "{output}");
    assert_eq!(output.matches("_$compiledStateMember(").count(), 2, "{output}");
    assert!(output.contains("(next()).value = _$compiledReadPath("), "{output}");
    assert!(output.contains("[_$compiledReadPath("), "{output}");
    assert!(output.contains("local.x"), "{output}");
    assert!(output.contains("[state.n] = source"), "{output}");
}

#[test]
fn loop_member_targets_preserve_native_iteration_and_shadowing() {
    let output = transform_module(
        r#"
import {useState} from '@rue-js/rue';
export function View() {
 const [state] = useState({n:'A'});
 const change = (rows) => {
   for (state.n of rows) { if (stop()) break; }
   for ([state[next()]] of rows) {}
   for (state.n in rows) {}
   for (const state of rows) { [state.n] = rows; }
 };
 return <p onClick={change}>{state.n}</p>;
}"#,
    );
    assert_reparses(&output);
    assert!(!output.contains("state-escape"), "{output}");
    assert_eq!(output.matches("_$compiledStateMember(").count(), 3, "{output}");
    assert!(output.contains(r#"("n").value of rows"#), "{output}");
    assert!(output.contains("(next()).value] of rows"), "{output}");
    assert!(output.contains(r#"("n").value in rows"#), "{output}");
    assert!(output.contains("[state.n] = rows"), "{output}");
}

#[test]
fn optional_delete_preserves_computed_keys_and_chain_boundaries() {
    let output = transform_module(
        r#"
import {useState} from '@rue-js/rue';
export function View() {
 const [state] = useState({obj:{n:'A'}, absent:null});
 const remove = () => [
   delete state.obj?.n,
   delete state.absent?.[first()]?.[second()].n,
   delete (state.absent?.n)[after()],
   delete state.obj.n
 ];
 return <p onClick={remove}>{state.obj?.n}{'n' in state.obj}</p>;
}"#,
    );
    assert_reparses(&output);
    assert_eq!(output.matches("_$compiledStateDelete)").count(), 2, "{output}");
    for key in ["first()", "second()", "after()"] {
        assert_eq!(output.matches(key).count(), 1, "{output}");
    }
    assert_eq!(output.matches("_$compiledStateDelete(").count(), 2, "{output}");
    assert!(output.contains(")?.(\"n\") ?? true"), "{output}");
    assert!(output.contains("))(after())"), "{output}");
    assert!(output.contains("?.(first())"), "{output}");
    assert!(output.contains("?.(second())"), "{output}");
    assert!(output.contains(" in _$compiledReadPath("), "{output}");
}

#[test]
fn optional_and_wrapped_array_mutators_capture_before_arguments() {
    // Round 6 K01–K05, K07–K10, K21–K24, K26, K31–K32.
    let src = r#"
import {useState} from '@rue-js/rue';
export function View() {
 const [s] = useState({items:[], absent:null, tool:{push(x){return this.name+x}}});
 const change = () => {
   s.items.push(1);
   s.items['push'](2);
   s.items?.push(3);
   s.items.push?.(4);
   (s.items.push)(5);
   s.items!.push(7);
   s.items?.['push'](8);
   s?.items.push(9);
   s.items.splice(1,0,10);
   s.absent?.[key()]?.push?.(next());
   (s.absent?.push)(after());
   (s?.items).push?.(methodArg());
   return (s.tool.push)(value());
 };
 const local = (s) => s.items?.push(11);
 const other = (obj) => (obj.push)(12);
 const read = () => s.items.slice(13);
 return <p onClick={change}>{s.items.length}{local}{other}{read}</p>;
}"#;
    for transform in [crate::apply_compiled, crate::apply_server, crate::apply_hydrate] {
        let output = transform_with(src, transform);
        assert_reparses(&output);
        assert_eq!(output.matches("_$compiledStateRoot(").count(), 13, "{output}");
        assert_eq!(output.matches("_$compiledStateMutator(").count(), 13, "{output}");
        assert!(!output.contains("state-escape"), "{output}");
        for fragment in [
            r#""push")(1)"#,
            r#""push")(2)"#,
            r#""push", true)?.(3)"#,
            r#""push", void 0, true)?.(4)"#,
            r#""push")(5)"#,
            r#""push")(7)"#,
            r#""push", true)?.(8)"#,
            r#"true)?.("items"), "push", false)?.(9)"#,
            r#""splice")(1, 0, 10)"#,
            r#"true)?.(key()), "push", true, true)?.(next())"#,
            r#""push", true)(after())"#,
            r#"true)?.("items"), "push", void 0, true)?.(methodArg())"#,
            r#"("tool"), "push")(value())"#,
            "s.items?.push(11)",
            "(obj.push)(12)",
            ".slice(13)",
        ] {
            assert!(output.contains(fragment), "{fragment}: {output}");
        }
        for effect in ["key()", "next()", "after()", "methodArg()", "value()"] {
            assert_eq!(output.matches(effect).count(), 1, "{output}");
        }
    }
}

#[test]
fn captured_const_mutator_names_respect_scope_and_initialization() {
    // Round 6 K06, K25. The native parser also exercises unresolved (empty context) IDs.
    let src = r#"
import {useState} from '@rue-js/rue';
export function View() {
 const [s] = useState({items:[]});
 const method = 'push';
 const change = () => s.items[method](first());
 const inner = () => { const method = 'splice'; return s.items[method](0, 1); };
 const optional = () => { return s.items?.[method]?.(second()); };
 const other = (obj) => obj[method](third());
 return <p onClick={change}>{s.items.length}{optional}{other}{inner}</p>;
}"#;
    for transform in [crate::apply_compiled, crate::apply_server, crate::apply_hydrate] {
        let output = transform_with(src, transform);
        assert_reparses(&output);
        assert_eq!(output.matches("_$compiledStateMutator(").count(), 3, "{output}");
        assert!(!output.contains("state-escape"), "{output}");
        for fragment in [
            r#"("items"), "push")(first())"#,
            r#"("items"), "splice")(0, 1)"#,
            r#"("items"), "push", true, true)?.(second())"#,
            "obj[method](third())",
        ] {
            assert_eq!(output.matches(fragment).count(), 1, "{output}");
        }
    }
}

#[test]
fn dynamic_and_shadowed_method_keys_keep_js_evaluation() {
    let output = transform_module(
        r#"
import {useState} from '@rue-js/rue';
export function View() {
 const [s] = useState({items:[]});
 const method = 'push';
 const early = () => s.items[later](earlyArg());
 const later = 'push';
 const change = (method) => s.items[method](paramArg());
 const nested = () => {
   s.items[method](beforeArg());
   const method = 'slice';
   s.items[method](afterArg());
 };
 let mutable = 'push';
 const dynamic = () => s.items[mutable](mutableArg());
 const computed = () => s.items?.[key()]?.(next());
 return <p onClick={change}>{s.items.length}{nested}{dynamic}{computed}{early}</p>;
}"#,
    );
    assert_reparses(&output);
    assert!(!output.contains("_$compiledStateMutator("), "{output}");
    for fragment in [
        "[later](earlyArg())",
        "[method](paramArg())",
        "[method](beforeArg())",
        "[method](afterArg())",
        "[mutable](mutableArg())",
        "?.[key()]?.(next())",
    ] {
        assert_eq!(output.matches(fragment).count(), 1, "{output}");
    }
}
