// check-lint.mjs acceptance cases for paper/no-class-fragments: [directory, name, source, rule].
export const classCases = [
  ['apps/webv3/src', 'condition-constants', 'import {cn} from "paper-ui"; const BASE = "/contests"; const tab = "overview"; export const Example = ({path, isActive}: {path: string, isActive: (t: string) => boolean}) => <a className={cn("p-2", path.startsWith(BASE) && "font-semibold", isActive(tab) && "underline")} />', null],
  ['apps/webv3/src', 'aliased-helper-constant', 'import {cn as cx} from "paper-ui"; const inset = "p-4"; export const Example = () => <div className={cx(inset)} />', 'paper/no-class-fragments'],
  ['apps/webv3/src', 'aliased-helper-value', 'import {cn as join} from "paper-ui"; const build = (wide: boolean) => join("p-[17px]", wide && "w-full"); export const Example = () => <div className={build(true)} />', 'paper/no-arbitrary-values'],
  ['apps/webv3/src', 'predicate-constant', 'const ADMIN = "admin"; export const Example = ({roles}: {roles: string[]}) => <div className={roles.includes(ADMIN) ? "p-4" : "p-2"} />', null],
  ['apps/webv3/src', 'option-constants', 'import {buttonClassName} from "paper-ui"; const variant = "ghost"; const title = "Standings"; const label = "Save"; export const Example = ({styles}: {styles: Record<string, string>}) => <><a className={buttonClassName({variant})} /><div classNames={{title: "mt-4"}} /><div className={styles.label} title={title} aria-label={label} /></>', null],
  ['apps/webv3/src', 'slot-constant', 'const heading = "mt-4"; export const Example = () => <div classNames={{title: heading}} />', 'paper/no-class-fragments'],
  ['apps/webv3/src', 'class-constant', 'const cardClassName = "p-4"; export const Example = () => <div className={cardClassName} />', 'paper/no-class-fragments'],
  ['apps/webv3/src', 'upper-class-constant', 'const LINK_CLASS = `text-link`; export const Example = () => <a className={LINK_CLASS} />', 'paper/no-class-fragments'],
  ['apps/webv3/src', 'class-fragment', 'export const Example = ({size}: {size: string}) => <div className={`p-${size}`} />', 'paper/no-class-fragments'],
  ['apps/webv3/src', 'complete-classes', 'import {cn} from "paper-ui"; export const Example = ({wide, extra}: {wide: boolean, extra: string}) => <div className={cn("p-4", wide && "w-full", `${extra} mt-4`)} />', null],
  ['apps/webv3/src', 'status-constant', 'const ACTIVE = "active"; export const Example = ({status}: {status: string}) => <div className={status === ACTIVE ? "p-4" : "p-2"} />', null],
  ['apps/webv3/src', 'used-string-constant', 'const styles = "p-4"; export const Example = () => <div className={styles} />', 'paper/no-class-fragments'],
  ['apps/webv3/src', 'unrelated-string-constant', 'const label = "Save"; export const Example = () => <a href="/save" aria-label={label} />', null],
  ['apps/webv3/src', 'class-name-in-another-scope', 'function label() { const value = "Loading"; return value } export const Example = ({value}: {value: string}) => <div className={value}>{label()}</div>', null],
]
