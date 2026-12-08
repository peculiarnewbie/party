import {
  ErrorComponent,
  Link,
  useRouter,
} from '@tanstack/solid-router'
import type { ErrorComponentProps } from '@tanstack/solid-router'

export function DefaultCatchBoundary(props: ErrorComponentProps) {
  const router = useRouter()

  console.error('DefaultCatchBoundary Error:', props.error)

  const linkClass =
    'px-2 py-1 bg-gray-600 dark:bg-gray-700 rounded-sm text-white uppercase font-extrabold'

  return (
    <div class="min-w-0 flex-1 p-4 flex flex-col items-center justify-center gap-6">
      <ErrorComponent error={props.error} />
      <div class="flex gap-2 items-center flex-wrap">
        <button
          onClick={() => {
            router.invalidate()
          }}
          class={linkClass}
        >
          Try Again
        </button>
        <Link to="/" class={linkClass}>
          Home
        </Link>
        <Link
          to="/"
          class={linkClass}
          onClick={(e) => {
            e.preventDefault()
            window.history.back()
          }}
        >
          Go Back
        </Link>
      </div>
    </div>
  )
}
