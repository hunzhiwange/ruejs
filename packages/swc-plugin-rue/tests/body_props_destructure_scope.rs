//! SWC 函数体内属性解构遮蔽与可变绑定保护回归测试
use std::sync::Arc;
use swc_core::common::{FileName, SourceMap};
use swc_ecma_parser::{Parser, StringInput, Syntax};
use swc_plugin_rue::apply_compiled;

mod utils;

fn compile(src: &str) -> String {
    let (program, cm) = utils::parse(src, "BodyPropsDestructureScope.tsx");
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
fn does_not_rewrite_shadowed_props_param_inside_nested_helper_function() {
    let src = r##"
export function Panel(props) {
  const helperArrow = (props) => {
    const { label } = props;
    return label;
  };

  function helperFn(props) {
    const { text } = props;
    return text;
  }

  const readBlockLocal = () => {
    const props = getOther();
    const { title } = props;
    if (title) {
      const { nested } = props;
      return `${title}:${nested}`;
    }
    return title;
  };

  let blockValue = '';
  {
    const props = getOther();
    const { title } = props;
    blockValue = title;
  }

  const keys = Object.keys(props);
  return (
    <div>
      {props.heading}-{keys.length}-{helperArrow({ label: 'a' })}-{helperFn({ text: 'b' })}-
      {readBlockLocal()}-{blockValue}
    </div>
  );
}

export const ArrowPanel = (props) => {
  const helper = (props) => {
    const { badge } = props;
    return badge;
  };
  const keys = Object.keys(props);
  return <section>{props.heading}-{keys.length}-{helper({ badge: 'ok' })}</section>;
};
"##;

    let out = compile(src);
    assert_valid_js(&out);
    let out_compact = compact(&out);

    // 外层组件自身的动态 props 读取仍应通过控制器辅助函数访问
    assert!(out_compact.contains("_$compiledPropsKeys(props)"), "{out}");
    assert!(out_compact.contains("_$compiledPropsGet(props,\"heading\")"), "{out}");

    // 内层同名 props 形参或局部声明的解构不得被误改写为外层 _$compiledPropsGet
    for shadowed_key in ["label", "text", "title", "nested", "badge"] {
        let wrong_get = format!("_$compiledPropsGet(props,\"{shadowed_key}\")");
        assert!(
            !out_compact.contains(&wrong_get),
            "shadowed props key `{shadowed_key}` should not be rewritten to `{wrong_get}`:\n{out}"
        );
    }

    assert!(out_compact.contains("const{label}=props;returnlabel;"), "{out}");
    assert!(out_compact.contains("const{text}=props;returntext;"), "{out}");
    assert!(out_compact.contains("const{title}=props;"), "{out}");
    assert!(out_compact.contains("const{nested}=props;"), "{out}");
    assert!(out_compact.contains("const{badge}=props;returnbadge;"), "{out}");
}

#[test]
fn preserves_mutable_let_destructure_and_loop_or_catch_shadowed_bindings() {
    let src = r##"
export function CounterList(props) {
  let { count = 0 } = props;
  count += 1;

  const { item, index, key, err, list, map } = props;
  const collected = [];

  for (let index = 0; index < 2; index++) {
    collected.push(index);
  }

  for (const item of list) {
    collected.push(item);
  }

  for (const key in map) {
    collected.push(key);
  }

  try {
    mayThrow(err);
  } catch (err) {
    collected.push(err);
  }

  const keys = Object.keys(props);
  return (
    <div>
      {count}-{item}-{index}-{key}-{err}-{collected.length}-{keys.length}
    </div>
  );
}
"##;

    let out = compile(src);
    assert_valid_js(&out);
    let out_compact = compact(&out);

    // let 可变解构不得被删除，必须保留可变绑定且支持后续 count += 1
    assert!(
        out_compact.contains("let{count=0}=_$compiledPropsSnapshot(props)"),
        "expected mutable let destructure to remain with snapshot:\n{out}"
    );
    assert!(out_compact.contains("count+=1"), "{out}");
    assert!(!out_compact.contains("\"count\""), "{out}");

    // 未遮蔽位置（外层 JSX、for-of/for-in 右值、try 体）仍应读取实时 props
    assert!(out_compact.contains("\"item\")"), "{out}");
    assert!(out_compact.contains("\"index\")"), "{out}");
    assert!(out_compact.contains("\"key\")"), "{out}");
    assert!(out_compact.contains("\"err\")"), "{out}");
    assert!(out_compact.contains("of_$compiledPropsGet("), "{out}");
    assert!(out_compact.contains("in_$compiledPropsGet("), "{out}");
    assert!(out_compact.contains("mayThrow(_$compiledPropsGet("), "{out}");

    // for / for-of / for-in / catch 内被遮蔽的同名绑定必须保持局部读取
    assert!(
        out_compact.contains("for(letindex=0;index<2;index++){collected.push(index);}"),
        "for-stmt shadowed `index` was rewritten:\n{out}"
    );
    assert!(
        out_compact.contains("for(constitemof_$compiledPropsGet(")
            && out_compact.contains("){collected.push(item);}"),
        "for-of shadowed `item` was rewritten:\n{out}"
    );
    assert!(
        out_compact.contains("for(constkeyin_$compiledPropsGet(")
            && out_compact.contains("){collected.push(key);}"),
        "for-in shadowed `key` was rewritten:\n{out}"
    );
    assert!(
        out_compact.contains("catch(err){collected.push(err);}"),
        "catch-clause shadowed `err` was rewritten:\n{out}"
    );
}

#[test]
fn does_not_rewrite_props_shadowed_by_catch_or_loops_and_preserves_var_or_assigned_destructure() {
    let src = r##"
export function ScopedProps(props) {
  var { step = 1 } = props;
  step += 2;

  const { locked = 0 } = props;
  const mutateLocked = () => {
    locked = 2;
  };

  const out = [];

  try {
    runTask();
  } catch (props) {
    const { message } = props;
    out.push(message);
  }

  for (const props of [{ tag: 'x' }]) {
    const { tag } = props;
    out.push(tag);
  }

  for (const props in { a: 1 }) {
    const { length } = props;
    out.push(length);
  }

  const walk = () => {
    for (let props = getHead(); props; props = props.next) {
      const { val } = props;
      out.push(val);
    }
  };

  const keys = Object.keys(props);
  return <div>{props.heading}-{step}-{locked}-{out.length}-{keys.length}-{walk()}-{mutateLocked()}</div>;
}
"##;

    let out = compile(src);
    assert_valid_js(&out);
    let out_compact = compact(&out);

    assert!(out_compact.contains("var{step=1}=_$compiledPropsSnapshot(props)"), "{out}");
    assert!(out_compact.contains("step+=2"), "{out}");
    assert!(!out_compact.contains("\"step\""), "{out}");

    assert!(out_compact.contains("const{locked=0}=_$compiledPropsSnapshot(props)"), "{out}");
    assert!(out_compact.contains("locked=2"), "{out}");
    assert!(!out_compact.contains("\"locked\""), "{out}");

    assert!(out_compact.contains("_$compiledPropsKeys(props)"), "{out}");
    assert!(out_compact.contains("_$compiledPropsGet(props,\"heading\")"), "{out}");
    for shadowed_key in ["message", "tag", "length", "val"] {
        let wrong_get = format!("_$compiledPropsGet(props,\"{shadowed_key}\")");
        assert!(
            !out_compact.contains(&wrong_get),
            "shadowed props key `{shadowed_key}` should not be rewritten:\n{out}"
        );
    }

    assert!(out_compact.contains("const{message}=props;out.push(message);"), "{out}");
    assert!(out_compact.contains("const{tag}=props;out.push(tag);"), "{out}");
    assert!(out_compact.contains("const{length}=props;out.push(length);"), "{out}");
    assert!(out_compact.contains("const{val}=props;out.push(val);"), "{out}");
}
