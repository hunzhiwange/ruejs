import type { FC } from '@rue-js/rue'
import DocSearchBox from './DocSearchBox'

const SearchPage: FC = () => (
  <section className="mx-auto max-w-4xl">
    <h1 className="mb-6 text-3xl font-bold tracking-tight">搜索文档</h1>
    <DocSearchBox standalone />
  </section>
)

export default SearchPage
