export const installDocCodeCopy = (doc: Document = document) => {
  const onClick = async (event: Event) => {
    if (!(event.target instanceof Element)) return
    const button = event.target.closest<HTMLButtonElement>('.copy-code-btn')
    const code = button?.closest('.doc-code-wrapper')?.querySelector('pre')?.textContent
    if (!button || !code || button.disabled) return

    const label = button.textContent
    button.disabled = true
    try {
      await navigator.clipboard.writeText(code)
      button.textContent = '已复制'
    } catch {
      button.textContent = '复制失败'
    }
    setTimeout(() => {
      button.textContent = label
      button.disabled = false
    }, 1500)
  }
  doc.addEventListener('click', onClick)
  return () => doc.removeEventListener('click', onClick)
}
