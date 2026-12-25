//! SWC 列表与组件 Props 数组/对象剩余解构语义测试
use swc_plugin_rue::apply;

mod utils;

fn compile(src: &str) -> String {
    let (program, cm) = utils::parse(src, "ListRestDestructure.tsx");
    let program = apply(program);
    utils::strip_marker(&utils::emit(program, cm))
}

fn compact(src: &str) -> String {
    src.chars().filter(|ch| !ch.is_whitespace()).collect()
}

#[test]
fn compiles_array_rest_destructure_in_map_and_props_to_slice() {
    let list_src = r##"
import { type FC, reactive } from '@rue-js/rue'

const App: FC = () => {
  const state = reactive({
    rows: [
      ['a', 'x', 'y'],
      ['b', 'z'],
    ] as [string, ...string[]][],
  })

  return (
    <div>
      <ul>
        {state.rows.map(([id, ...tags]) => (
          <li key={id}>{tags.join(',')}</li>
        ))}
      </ul>
      <ol>
        {state.rows.map(([, ...rest]) => (
          <li>{rest.length}</li>
        ))}
      </ol>
    </div>
  )
}

export default App
"##;

    let list_out = compile(list_src);
    let list_compact = compact(&list_out);

    assert!(list_compact.contains(".slice(1).join(',')"), "{list_out}");
    assert!(!list_compact.contains("[1].join(',')"), "{list_out}");
    assert!(list_compact.contains(".slice(1).length"), "{list_out}");
    assert!(!list_compact.contains("[1].length"), "{list_out}");

    let props_src = r##"
import { type FC } from '@rue-js/rue'

const TagList: FC<{ pair: [string, ...string[]] }> = ({ pair: [id, ...tags] }) => (
  <div>
    <span>{id}</span>
    <p>{tags.join(',')}</p>
  </div>
)

const Elided: FC<{ tuple?: [string, ...string[]] }> = ({ tuple: [, ...rest] = [] }) => (
  <div>{rest.length}</div>
)

export { TagList, Elided }
"##;

    let props_out = compile(props_src);
    let props_compact = compact(&props_out);

    assert!(props_compact.contains(".slice(1).join(',')"), "{props_out}");
    assert!(!props_compact.contains("[1].join(',')"), "{props_out}");
    assert!(props_compact.contains(").slice(1).length"), "{props_out}");
    assert!(!props_compact.contains("[1].length"), "{props_out}");
}

#[test]
fn compiles_object_rest_destructure_in_map_with_omit_props() {
    let src = r##"
import { type FC, reactive } from '@rue-js/rue'

const App: FC = () => {
  const state = reactive({
    items: [
      { id: '1', 'data-secret': 'top-secret', title: 'First', role: 'button' },
    ],
    indexed: [
      { id: '2', secret: 'hidden', 0: 'zero', 'aria-label': 'Item' },
    ],
    nested: [
      ['row-1', { hidden: true, 'aria-live': 'polite' }, 't1', 't2'],
    ] as [string, { hidden: boolean; 'aria-live': string }, ...string[]][],
  })

  return (
    <div>
      {state.items.map(({ id, 'data-secret': secret, ...attrs }) => (
        <button key={id} {...attrs}>{secret}</button>
      ))}
      {state.indexed.map(({ id, secret, 0: first, ...domAttrs }) => (
        <div key={id} {...domAttrs}>{first}</div>
      ))}
      {state.nested.map(([id, { hidden, ...meta }, ...tags]) => (
        <section key={id} {...meta}>{hidden ? tags.join(',') : ''}</section>
      ))}
    </div>
  )
}

const Panel: FC<{ pair: [string, ...string[]]; label?: string }> = ({
  pair: [id, ...tags],
  ...attrs
}) => (
  <section {...attrs}>
    <span>{id}</span>
    <p>{tags.join(',')}</p>
  </section>
)

export { App, Panel }
"##;

    let out = compile(src);
    let out_compact = compact(&out);

    assert!(
        out.contains("_$compiledOmitProps") && out.contains("@rue-js/rue/internal/component"),
        "{out}"
    );
    assert!(
        out_compact.contains("_$compiledOmitProps(_$rowItem1.get(),[\"id\",\"data-secret\"])"),
        "{out}"
    );
    assert!(
        out_compact.contains("_$compiledOmitProps(_$rowItem2.get(),[\"id\",\"secret\",\"0\"])"),
        "{out}"
    );
    assert!(out_compact.contains("_$compiledOmitProps(_$rowItem3.get()[1],[\"hidden\"])"), "{out}");
    assert!(out_compact.contains("_$rowItem3.get().slice(2).join(',')"), "{out}");
    assert!(out_compact.contains(".slice(1).join(',')"), "{out}");
    assert!(
        out_compact
            .contains("_$compiledOmitProps(_$compiledPropsSnapshot(__rue_props),[\"pair\"])"),
        "{out}"
    );
}
