// 缺失键从空原型读取，保持对状态的订阅，不产生自有属性或影响 in 判断。
export const createMissingKeyPrototype = (track: () => void): object =>
  new Proxy(Object.create(null), {
    get: (_, key) => {
      if (typeof key === 'string') track()
      return undefined
    },
  })
