mod utils;
use swc_plugin_rue::{apply_hydrate, apply_server};

#[test]
fn both_targets_emit_one_row_body_and_key_per_return() {
    let source = r#"
export const View = props => <ul>{props.rows.map(({id}, i, items) => {
  const local = props.body(id);
  const nested = xs => xs.map(x => { return x + i });
  if (!local) return;
  if (i) return <li key={props.other(local)}>{nested(items)}</li>;
  return <li key={props.pick(local)}>{local}</li>;
})}{props.rows.map(x => <b key={props.direct(x)} />)}</ul>"#;
    let (program, cm) = utils::parse(source, "rows.tsx");
    for (output, operation) in [
        (utils::emit(apply_server(program.clone()), cm.clone()), "_$writeList"),
        (utils::emit(apply_hydrate(program), cm), "_$claimList"),
    ] {
        utils::parse(&output, "generated.tsx");
        assert_eq!(output.matches(operation).count(), 3, "{output}");
        for call in [r#""body""#, r#""other""#, r#""pick""#, r#""direct""#, "return x +"] {
            assert_eq!(output.matches(call).count(), 1, "{output}");
        }
    }
}

#[test]
fn conditional_rows_capture_only_the_selected_key() {
    let source = r#"
export const View = p => <ul>{p.rows.map(x => (p.test(x)
  ? <li key={p.first(x)}/>
  : p.visible(x) && <li key={p.second(x)}/>) as any)}</ul>"#;
    let (program, cm) = utils::parse(source, "rows.tsx");
    for output in [
        utils::emit(apply_server(program.clone()), cm.clone()),
        utils::emit(apply_hydrate(program), cm),
    ] {
        utils::parse(&output, "generated.tsx");
        for call in ["test", "visible", "first", "second"] {
            assert_eq!(output.matches(&format!("\"{call}\"")).count(), 1, "{output}");
        }
        assert!(!output.contains("writeRange") && !output.contains("claimRange"), "{output}");
    }
}

#[test]
fn retained_plan_reads_selected_locals_without_repeating_setup() {
    let source = r#"
export const View = p => <ul>{p.rows.map(x => {
  const {label} = x;
  if (!label) return <li key={x.id}/>;
  const text = p.derive(label);
  return <li key={p.pick(x.id)} title={text} onClick={()=>p.hit(label)}>{text}</li>;
})}</ul>"#;
    let (program, cm) = utils::parse(source, "rows.tsx");
    let server = utils::emit(apply_server(program.clone()), cm.clone());
    let client = utils::emit(apply_hydrate(program), cm);
    assert!(!server.contains(".capture("), "{server}");
    assert_eq!(client.matches(".capture(").count(), 1, "{client}");
    assert_eq!(client.matches(".get(").count(), 3, "{client}");
    for output in [server, client] {
        for call in ["derive", "pick"] {
            assert_eq!(output.matches(&format!("\"{call}\"")).count(), 1, "{output}");
        }
    }
}
