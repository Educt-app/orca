// Educt fork: the author filter's button and menu, on a chat's header and at the top of a room. It
// shows only where two or more authors wrote (the server's own window counts as one author).
import { Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useEductMyAccounts } from '../people/educt-me'
import { setEductAuthorPick, useEductAuthorScope, type EductAuthor } from './educt-author-filter'

const EVERYONE = 'educt-everyone'

export function EductAuthorFilter({
  scope,
  placement
}: {
  scope: string | null | undefined
  placement: 'header' | 'room'
}): React.JSX.Element | null {
  const t = useTranslate()
  const { pick, authors } = useEductAuthorScope(scope)
  const mine = useEductMyAccounts()
  if (!scope || (authors.length < 2 && pick === null)) {
    return null
  }
  const nameOf = (author: EductAuthor): string =>
    mine.has(author.key)
      ? t('educt.authorFilter.you', 'You')
      : (author.name ?? t('educt.authorFilter.server', 'Server'))
  const picked = authors.find((author) => author.key === pick)
  const label = t('educt.authorFilter.label', 'Filter by author')
  const full = picked ? `${label} · ${nameOf(picked)}` : label
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            {placement === 'header' ? (
              <Button
                type="button"
                variant="pane-title"
                size="icon-xs"
                aria-label={full}
                data-educt-author-filter=""
              >
                <Users className={cn('size-3.5', pick !== null && 'text-foreground')} />
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={full}
                data-educt-author-filter=""
              >
                <Users className="size-3.5" />
                {picked ? nameOf(picked) : label}
              </Button>
            )}
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {full}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuRadioGroup
          value={pick ?? EVERYONE}
          onValueChange={(value) => setEductAuthorPick(scope, value === EVERYONE ? null : value)}
        >
          <DropdownMenuRadioItem value={EVERYONE}>
            {t('educt.authorFilter.everyone', 'Everyone')}
          </DropdownMenuRadioItem>
          {authors.map((author) => (
            <DropdownMenuRadioItem key={author.key} value={author.key}>
              {nameOf(author)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
