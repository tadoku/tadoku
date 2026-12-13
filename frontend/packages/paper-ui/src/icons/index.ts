import { cn } from "../foundations/variants";

// Outline icons are the Paper default for actions and navigation.
export {
  FunnelIcon,
  ArrowDownTrayIcon,
  ArrowPathIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowRightStartOnRectangleIcon,
  ArrowTopRightOnSquareIcon,
  Bars3BottomLeftIcon,
  Bars3Icon,
  BookOpenIcon,
  CalendarDaysIcon,
  ChatBubbleLeftRightIcon,
  ClockIcon,
  Cog6ToothIcon,
  DocumentTextIcon,
  HomeIcon,
  LanguageIcon,
  MegaphoneIcon,
  NewspaperIcon,
  MoonIcon,
  ShieldCheckIcon,
  SunIcon,
  TrophyIcon,
  UserIcon,
  UsersIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  EllipsisHorizontalIcon,
  MagnifyingGlassIcon,
  PencilSquareIcon,
  PlusIcon,
  TrashIcon,
  UserCircleIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";

// Solid icons are reserved for status and confirmation.
export {
  CheckIcon,
  CheckCircleIcon,
  ExclamationCircleIcon,
  ExclamationTriangleIcon,
  InformationCircleIcon,
  XCircleIcon,
} from "@heroicons/react/24/solid";

export const iconSizeClassNames = {
  compact: "paper-icon-compact inline-block flex-none align-middle size-icon-sm",
  default: "paper-icon-default inline-block flex-none align-middle size-icon",
  prominent: "paper-icon-prominent inline-block flex-none align-middle size-icon-lg",
  emptyState: "paper-icon-empty-state inline-block flex-none align-middle size-icon-xl",
} as const;

export type IconSize = keyof typeof iconSizeClassNames;

export function iconClassName(size: IconSize = "default", className?: string) {
  return cn(iconSizeClassNames[size], className);
}
