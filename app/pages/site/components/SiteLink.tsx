import type { FC } from '@rue-js/rue'
import { useRouter } from '@rue-js/router'

// A native link works in both the block and claim compiler targets.
const SiteLink: FC<{
  to: string
  className?: string
  current?: boolean
  sidebar?: boolean
}> = props => {
  const router = useRouter()
  const prefetch = () => void router.prefetch(props.to).catch(() => {})
  return (
    <a
      href={props.to}
      className={props.className}
      aria-current={props.current ? 'page' : undefined}
      data-rue-sidebar-href={props.sidebar ? props.to : undefined}
      onClick={(event: MouseEvent) => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          event.altKey
        )
          return
        event.preventDefault()
        void router.push(props.to)
      }}
      onPointerEnter={prefetch}
      onFocus={prefetch}
    >
      {props.children}
    </a>
  )
}
export default SiteLink
