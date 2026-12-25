// Fixture for classifyAppRoute integration test: revalidate=false → static.
// Text.js treats revalidate=false as "never revalidate" (fully static, cache indefinitely).
export const revalidate = false

export default function RevalidateFalsePage() {
  return <p>revalidate-false</p>
}
