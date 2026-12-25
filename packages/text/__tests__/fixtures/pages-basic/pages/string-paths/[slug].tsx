interface StringPathProps {
  slug: string
}

export default function StringPath({ slug }: StringPathProps) {
  return (
    <div>
      <h1>String path</h1>
      <p>Slug: {slug}</p>
    </div>
  )
}

// Text.js allows getStaticPaths to return `paths` as either:
//   - Array<{ params: { ... } }>
//   - Array<string>
export async function getStaticPaths() {
  return {
    paths: ['/string-paths/hello-world', '/string-paths/another-one'],
    fallback: false,
  }
}

export async function getStaticProps({ params }: { params: { slug: string } }) {
  return {
    props: {
      slug: params.slug,
    },
  }
}
