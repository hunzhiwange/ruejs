import { createHash } from 'node:crypto'
import path from 'node:path'
import MagicString from 'magic-string'

// Lower the two DOM allocation instructions after SWC. Only rewrite calls
// bound to compiler helpers, never source strings containing example code.
export const blockHydration = root => ({
  name: 'rue:block-hydration',
  enforce: 'post',
  transform(code, id) {
    if (
      !code.includes('_$template') &&
      !code.includes('_$createElement') &&
      !code.includes('_$compiledCreateElement')
    )
      return
    const tree = this.parse(code)
    const helpers = new Set()
    for (const node of tree.body) {
      if (node.type === 'ImportDeclaration' && node.source.value.endsWith('/internal/dom'))
        for (const spec of node.specifiers) helpers.add(spec.local.name)
    }
    if (!helpers.size) return
    const output = new MagicString(code)
    const key = createHash('sha256')
      .update(path.relative(root, id).split(path.sep).join('/'))
      .digest('base64url')
      .slice(0, 8)
    let index = 0
    // SWC lowers a text binding into allocate/insert/remove. Recognize the
    // whole instruction so the binding itself retains the server Text object.
    function visit(node) {
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          const statement = node[i]
          const decl = statement?.type === 'VariableDeclaration' && statement.declarations[0]
          const call = node[i + 1]?.expression
          if (
            decl &&
            decl.init?.type === 'CallExpression' &&
            /^_el\d+$/.test(decl.id.name) &&
            call?.type === 'CallExpression' &&
            call.arguments[0]?.name === decl.id.name &&
            call.arguments[1]?.type === 'Identifier' &&
            /^_el\d+$/.test(call.callee.object?.name)
          ) {
            const method = call.callee.property?.name
            const remove = node[i + 2]?.expression
            const text =
              method === 'insertBefore' &&
              decl.init.callee.name === '_$compiledCreateTextNode' &&
              remove?.callee?.property?.name === 'removeChild' &&
              remove.arguments[0]?.name === call.arguments[1].name
            const marker =
              method === 'replaceChild' && decl.init.callee.name === '_$compiledCreateComment'
            if (text || marker) {
              const end = i + (text ? 2 : 1)
              output.overwrite(
                decl.init.start,
                node[end].end,
                '_$bindPosition(' +
                  call.callee.object.name +
                  ',' +
                  call.arguments[1].name +
                  ',()=>' +
                  code.slice(decl.init.start, decl.init.end) +
                  ',' +
                  text +
                  ');',
              )
              i = end
              continue
            }
          }
          visit(statement)
        }
        return
      }
      if (!node || typeof node !== 'object') return
      if (
        node.type === 'MemberExpression' &&
        node.property?.name === 'firstChild' &&
        /^_(fragment|el\d+_fragment)$/.test(node.object.name)
      ) {
        output.appendLeft(node.start, '_$resolvePosition(')
        output.appendLeft(node.end, ')')
      }
      if (
        node.type === 'MemberExpression' &&
        node.property?.name === 'childNodes' &&
        /^_(root|el\d+)/.test(code.slice(node.start, node.end))
      ) {
        output.prependLeft(node.start, '_$templateChildren(')
        output.overwrite(node.object.end, node.end, ')')
      }
      if (node.type === 'CallExpression') {
        const fn = node.callee
        if (fn.property?.name === 'replaceChild' && /^_el\d+$/.test(fn.object?.name ?? '')) {
          output.overwrite(
            node.start,
            node.arguments[0].start,
            '_$replaceMarker(' + fn.object.name + ',',
          )
        }
        if (
          ['appendChild', 'insertBefore'].includes(fn.property?.name) &&
          /^_(root|el\d+)/.test(fn.object?.name ?? '')
        ) {
          output.overwrite(node.start, node.arguments[0].start, '_$place(' + fn.object.name + ',')
        }
        const template =
          fn.property?.name === 'cloneNode' &&
          fn.object?.property?.name === 'content' &&
          fn.object.object?.callee?.name?.startsWith('_$getTemplate') &&
          helpers.has('_$template')
        const element =
          helpers.has(fn.name) && ['_$compiledCreateElement', '_$createElement'].includes(fn.name)
        if (template || element) {
          const site = JSON.stringify(key + '-' + (index++).toString(36))
          if (template)
            output.overwrite(
              node.start,
              node.end,
              '_$resumeTemplate(' + site + ',' + code.slice(fn.object.start, fn.object.end) + ')',
            )
          else
            output.overwrite(
              fn.start,
              node.arguments[0].start,
              '_$resumeElement(' + site + ',' + fn.name + ',',
            )
          return
        }
      }
      for (const child of Object.values(node)) if (typeof child === 'object') visit(child)
    }
    visit(tree)
    if (!index) return
    output.prepend(
      'import {replaceMarker as _$replaceMarker,bindPosition as _$bindPosition,place as _$place,resolvePosition as _$resolvePosition,templateChildren as _$templateChildren,resumeTemplate as _$resumeTemplate,resumeElement as _$resumeElement} from "/packages/runtime/src/compiler-runtime/block-hydration";\n',
    )
    return { code: output.toString(), map: output.generateMap({ hires: true }) }
  },
})
