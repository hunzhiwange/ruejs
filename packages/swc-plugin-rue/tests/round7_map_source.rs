mod utils;

fn compile(src: &str) -> String {
    let (program, cm) = utils::parse(src, "round7.tsx");
    let out = utils::emit(swc_plugin_rue::apply(program), cm);
    let _ = utils::parse(&out, "round7.js");
    out
}

#[test]
fn y20_client_source() {
    let out = compile(
        r#"export const View = props => <ul>{props.read(props.rows).map((row, i, items) =>
      <li key={items[i].id}>{items[i] === row ? items.length - i : 'wrong row'}</li>
    )}</ul>"#,
    );
    assert!(out.contains("(row, i, items)=>items[i].id"), "{out}");
    assert!(out.contains("_$rowSource") && !out.contains("items.length"), "{out}");
}

#[test]
fn y20_client_shadowing() {
    let out = compile(
        r#"const items = ['outer']
    export const View = props => <ul title={items[0]}>{props.rows.map((row, i, items) =>
      <li key={row.id} onClick={() => props.log(items, [1].map(items => items + 1))}>{items.length}</li>
    )}</ul>"#,
    );
    assert!(
        out.contains("_$rowSource") && out.contains("items[0]") && out.contains("items + 1"),
        "{out}"
    );
}

#[test]
fn y20_key_only_preserves_mount_target() {
    let out = compile(
        r#"export const View = props => <ul>{props.rows.map((row, i, _$rowTarget) =>
      <li key={_$rowTarget[i].id}>{row.id}</li>
    )}</ul>"#,
    );
    assert!(out.contains("(row, i, _$rowTarget)=>_$rowTarget[i].id"), "{out}");
    assert!(!out.contains("_$rowSource") && out.contains("_$reconcileKeyedSingle"), "{out}");
}

#[test]
fn y20_source_avoids_captured_names() {
    let out = compile(
        r#"const _$rowSource1 = 'outer'
    export const View = props => <ul>{props.rows.map((row, i, items) =>
      <li key={row.id} onClick={() => props.log(_$rowSource1, items)}>{items.length}</li>
    )}</ul>"#,
    );
    assert!(
        out.contains("_$compiledSignal(_map1_current)")
            && !out.contains("const _$rowSource1 = _$compiledSignal"),
        "{out}"
    );
}
