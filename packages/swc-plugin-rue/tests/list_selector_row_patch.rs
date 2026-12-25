//! Simple native list rows with selector bindings must always initialize `_$rowPatchImpl`.

use swc_plugin_rue::apply;

mod utils;

fn transform_source(source: &str) -> String {
    let (program, cm) = utils::parse(source, "list-selector-row-patch.tsx");
    utils::normalize(&utils::strip_marker(&utils::emit(apply(program), cm)))
}

fn extract_row_patch_impl_body(output: &str) -> &str {
    let assign = output
        .find("_$rowPatchImpl =")
        .unwrap_or_else(|| panic!("expected `_$rowPatchImpl =` assignment in output: {output}"));
    let after_assign = &output[assign..];
    let arrow = after_assign
        .find("=>")
        .unwrap_or_else(|| panic!("expected arrow function for `_$rowPatchImpl`: {output}"));
    let after_arrow = after_assign[arrow + 2..].trim_start();
    assert!(
        after_arrow.starts_with('{'),
        "expected block body for `_$rowPatchImpl`: {after_arrow}"
    );
    let mut depth = 0usize;
    for (index, ch) in after_arrow.char_indices() {
        match ch {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return &after_arrow[..=index];
                }
            }
            _ => {}
        }
    }
    panic!("unclosed `_$rowPatchImpl` block in output: {output}");
}

#[test]
fn initializes_row_patch_impl_when_simple_native_row_only_has_selector_binding() {
    let output = transform_source(
        r##"
import { ref, type FC } from '@rue-js/rue';

type Row = { id: number };
declare const rows: { value: Row[] };
declare const select: (row: Row) => void;

const App: FC = () => {
  const activeId = ref(0);
  return (
    <ul>
      {rows.value.map(row => (
        <li
          key={row.id}
          className={activeId.value === row.id ? 'dot active' : 'dot'}
          onClick={() => select(row)}
        >
          static
        </li>
      ))}
    </ul>
  );
};
"##,
    );

    assert!(output.contains("_$reconcileKeyed"), "{output}");
    assert!(output.contains("_selector.subscribeKeyUnique("), "{output}");
    assert!(output.contains("let _$rowPatchImpl;"), "{output}");
    assert!(output.contains("_$rowPatchImpl();"), "{output}");
    assert_eq!(
        output.matches("_$rowPatchImpl =").count(),
        1,
        "expected exactly one `_$rowPatchImpl =` initialization: {output}"
    );
    let body = extract_row_patch_impl_body(&output);
    assert!(
        !body.contains("dot active"),
        "pure selector row patch should stay a no-op instead of re-evaluating static selector branches: {body}"
    );
}

#[test]
fn patches_selector_class_when_branches_read_row_fields() {
    let output = transform_source(
        r##"
import { type FC } from '@rue-js/rue';

type Row = { id: number; activeClass: string; idleClass: string };
declare const rows: { value: Row[] };
declare const active_selector: (id: number) => boolean;
declare const select: (row: Row) => void;

const App: FC = () => (
  <ul>
    {rows.value.map(row => (
      <li
        key={row.id}
        className={active_selector(row.id) ? row.activeClass : row.idleClass}
        onClick={() => select(row)}
      >
        static
      </li>
    ))}
  </ul>
);
"##,
    );

    assert!(output.contains("_$reconcileKeyed"), "{output}");
    assert!(output.contains("active_selector.subscribeKeyUnique("), "{output}");
    assert!(output.contains("let _$rowPatchImpl;"), "{output}");
    assert!(output.contains("_$rowPatchImpl();"), "{output}");
    assert_eq!(
        output.matches("_$rowPatchImpl =").count(),
        1,
        "expected exactly one `_$rowPatchImpl =` initialization: {output}"
    );
    let body = extract_row_patch_impl_body(&output);
    assert!(
        body.contains(".activeClass") && body.contains(".idleClass"),
        "selector branches reading row fields must re-evaluate inside `_$rowPatchImpl`: {body}\nfull: {output}"
    );
}

#[test]
fn keeps_row_field_selector_ternary_refreshing_on_row_update() {
    let output = transform_source(
        r##"
import { ref, type FC } from '@rue-js/rue';

type Row = { id: number; activeClass: string; idleClass: string };
declare const rows: { value: Row[] };
declare const select: (row: Row) => void;

const App: FC = () => {
  const activeId = ref(0);
  return (
    <ul>
      {rows.value.map(row => (
        <li
          key={row.id}
          className={activeId.value === row.id ? row.activeClass : row.idleClass}
          onClick={() => select(row)}
        >
          static
        </li>
      ))}
    </ul>
  );
};
"##,
    );

    assert!(output.contains("_$reconcileKeyed"), "{output}");
    if output.contains("let _$rowPatchImpl;") {
        assert_eq!(output.matches("_$rowPatchImpl =").count(), 1, "{output}");
        let body = extract_row_patch_impl_body(&output);
        assert!(
            body.contains(".activeClass") && body.contains(".idleClass"),
            "direct patch path must re-evaluate row fields: {body}"
        );
    } else {
        assert!(output.contains("effect("), "{output}");
        assert!(output.contains(".activeClass") && output.contains(".idleClass"), "{output}");
    }
}

#[test]
fn keeps_pure_selector_out_of_row_patch_when_row_also_has_text_binding() {
    let output = transform_source(
        r##"
import { ref, type FC } from '@rue-js/rue';

type Row = { id: number; label: string };
declare const rows: { value: Row[] };
declare const select: (row: Row) => void;

const App: FC = () => {
  const activeId = ref(0);
  return (
    <ul>
      {rows.value.map(row => (
        <li
          key={row.id}
          className={activeId.value === row.id ? 'dot active' : 'dot'}
          onClick={() => select(row)}
        >
          {row.label}
        </li>
      ))}
    </ul>
  );
};
"##,
    );

    assert!(output.contains("_$reconcileKeyed"), "{output}");
    assert!(output.contains("_selector.subscribeKeyUnique("), "{output}");
    assert_eq!(output.matches("_$rowPatchImpl =").count(), 1, "{output}");
    let body = extract_row_patch_impl_body(&output);
    assert!(body.contains(".label"), "text binding must still patch in `_$rowPatchImpl`: {body}");
    assert!(
        !body.contains("dot active"),
        "pure selector binding should not be duplicated into `_$rowPatchImpl`: {body}"
    );
}
