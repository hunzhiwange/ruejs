import { type FC, useRef } from '@rue-js/rue'
import PageContentAnchor from './PageContentAnchor'
import SidebarNavigation, { type SidebarSection } from './SidebarNavigation'

export type { SidebarItem, SidebarSection } from './SidebarNavigation'

type PersistentSidebarPlaygroundOptions = {
  sections: SidebarSection[]
  wrapperClassName?: string
  showCounts?: boolean
  fallbackToRoute?: boolean
}

type SidebarPlaygroundProps = {
  currentPath?: string
  children?: any
}

export const PersistentSidebarPlayground: FC<
  PersistentSidebarPlaygroundOptions & SidebarPlaygroundProps
> = ({
  sections,
  wrapperClassName,
  showCounts = false,
  fallbackToRoute = true,
  currentPath,
  children,
}) => {
  const contentRef = useRef<HTMLElement>()
  const rootClassName = [
    'sidebar-playground',
    wrapperClassName,
    'md:flex',
    'md:items-start',
    'md:gap-6',
    'xl:grid',
    'xl:grid-cols-[11.25rem_minmax(0,1fr)_15rem]',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div className={rootClassName} data-rue-client-mode="app">
      <div className="md:w-45 shrink-0">
        <SidebarNavigation
          sections={sections}
          currentPath={currentPath}
          showCounts={showCounts}
          fallbackToRoute={fallbackToRoute}
        />
      </div>
      <article ref={contentRef} class="component-preview min-w-0">
        {children}
      </article>
      <PageContentAnchor containerRef={contentRef} />
    </div>
  )
}
