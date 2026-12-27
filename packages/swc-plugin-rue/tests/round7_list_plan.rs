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
