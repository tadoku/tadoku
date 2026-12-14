#!/usr/bin/env python3
"""Claude Code PreToolUse hook for Bash, run by kubectl-context.sh.

Every kubectl call an agent runs names --context homelab-talos-prod and a Tadoku development namespace
(-n tdk-dev-<name> or -n tdk-perf), so agents reach only Tadoku's development namespaces of the shared homelab
production cluster, never its other namespaces, other identities or cluster-scoped resources. Local kubectl
commands (config, kustomize, version, completion) are exempt. The command is read the way Bash reads it (quotes,
escapes, line continuations, comments, separators, redirections, heredocs, $( and backticks) and each call's flags
the way kubectl's pflag reads them. Whatever the hook cannot read with certainty is refused: an unknown long flag
without =value, an unknown short flag, an unknown verb, a substituted resource or namespace.
ponytail: resources are matched by name, so cluster-scoped objects inside an applied file or heredoc are left to
RBAC, and kubectl reached through a script file or a shell reading stdin is not seen. This guards against agents'
mistakes, not against an agent set on evading it: it does not read $'...' quoting, functions, coproc, joined
env -S/flock --command values, substitutions spanning heredoc lines, or flags whose kind differs per verb (set env
--prefix), and refuses a few unusual but valid forms (< <(...), --filename=<(...)). Add cases when agents hit them.
"""
import json
import os
import re
import sys

CONTEXT = "homelab-talos-prod"
NAMESPACE = re.compile(r"tdk-dev-[a-z0-9-]+|tdk-perf")
CLUSTER_SCOPED = re.compile(
    r"no|nodes?|ns|namespaces?|pv|persistentvolumes?|sc|storageclass(es)?|crds?|customresourcedefinitions?"
    r"|clusterroles?|clusterrolebindings?|clusterissuers?|gatewayclass(es)?|ingressclass(es)?|pc|priorityclass(es)?"
    r"|csr|certificatesigningrequests?|apiservices?|(mutating|validating)webhookconfigurations?"
    r"|vap|vapb|map|mapb|(validating|mutating)admissionpolic(y|ies)|(validating|mutating)admissionpolicybindings?"
    r"|ccnp|ciliumclusterwidenetworkpolic(y|ies)|cn|ciliumnodes?|ciliumidentit(y|ies)|ccec"
    r"|ciliumclusterwideenvoyconfigs?|ciliumloadbalancerippools?|ippools?|ciliuml2announcementpolic(y|ies)"
    r"|ciliumpodippools?|ciliumbgp[a-z]*|runtimeclass(es)?|csidrivers?|csinodes?|vsc|vscs|vsclass(es)?"
    r"|volumesnapshotclass(es)?|volumesnapshotcontents?|volumeattachments?|flowschemas?"
    r"|prioritylevelconfigurations?|cs|componentstatus(es)?|servicecidrs?|ipaddress(es)?|deviceclass(es)?"
    r"|storageversionmigrations?|clustertrustbundles?"
)
VERBS = {
    "annotate", "api-resources", "api-versions", "apply", "attach", "auth", "autoscale", "certificate",
    "cluster-info", "completion", "config", "cordon", "cp", "create", "debug", "delete", "describe", "diff", "drain",
    "edit", "events", "exec", "explain", "expose", "get", "help", "kustomize", "label", "logs", "options", "patch",
    "port-forward", "proxy", "replace", "rollout", "run", "scale", "set", "taint", "top", "uncordon", "version",
    "wait",
}
DENIED_VERBS = {"proxy", "drain", "cordon", "uncordon", "taint", "cluster-info", "certificate"}
LOCAL_VERBS = {"config", "kustomize", "version", "completion", "help", "options"}
COMMAND_VERBS = {"exec", "run", "attach", "debug"}  # what follows -- is the container's command
POD_VERBS = {"logs", "exec", "attach", "port-forward"}  # they name a pod, so a substituted name is fine
# Flags that aim the call at another cluster or identity, or past namespaces.
REFUSED_FLAGS = {
    "server", "cluster", "kubeconfig", "kuberc", "user", "token", "username", "password", "raw", "all-namespaces",
    "as", "as-group", "as-uid", "as-user-extra", "client-certificate", "client-key", "certificate-authority",
    "tls-server-name", "insecure-skip-tls-verify",
}
VALUE_FLAGS = {
    "types", "load-restrictor", "context", "namespace", "output", "selector", "field-selector", "label-columns", "container", "filename",
    "kustomize", "field-manager", "request-timeout", "template", "sort-by", "since", "since-time", "tail",
    "timeout", "patch", "patch-file", "type", "image", "replicas", "from-literal", "from-file", "from-env-file",
    "overrides", "max-log-requests", "revision", "to-revision", "for", "port", "target-port", "name", "chunk-size",
    "grace-period", "limit-bytes", "cascade", "subresource", "env", "labels", "restart", "image-pull-policy",
    "pod-running-timeout", "profile", "profile-output", "target", "copy-to", "cache-dir", "v", "vmodule",
    "log-flush-frequency", "address", "retries", "resource-version", "requests", "limits", "serviceaccount",
    "role", "clusterrole", "group", "verb", "resource", "resource-name", "protocol", "cluster-ip", "external-ip",
    "min", "max", "cpu-percent", "current-replicas", "from", "schedule", "data", "key", "cert",
}
BOOL_FLAGS = {
    "minify", "flatten", "help", "enable-helm", "all-pods", "output-watch-events", "no-headers", "ignore-not-found", "timestamps", "previous", "show-labels", "server-side", "watch", "watch-only",
    "containers", "all", "all-containers", "force", "recursive", "follow", "stdin", "tty", "quiet", "wait",
    "overwrite", "record", "rm", "local", "prefix", "show-kind", "force-conflicts", "prune", "validate", "dry-run",
    "server-print", "show-managed-fields", "now", "match-server-version", "warnings-as-errors",
    "disable-compression", "list", "resolve", "privileged", "leave-stdin-open", "share-processes", "command",
    "attach", "interactive", "sum", "use-protocol-buffers", "ignore-errors", "append-hash", "save-config",
    "allow-missing-template-keys", "client", "no-preserve", "keep-annotations", "include-uninitialized",
}
VALUE_LETTERS = set("olLcfkpver")  # -n is read separately; -A and -s are refused
BOOL_LETTERS = set("itwqhR")
ASSIGNMENT = re.compile(r"[A-Za-z_][A-Za-z0-9_]*\+?=")
KEYWORDS = {"do", "then", "else", "if", "elif", "while", "until", "!", "{", "}"}
SHELLS = {"sh", "bash", "zsh", "dash"}
# Each wrapper's options that take a separate value, and how many operands come before the wrapped command.
WRAPPERS = {
    "sudo": ({"-u", "-g", "-C", "-D", "-h", "-p", "-r", "-t", "-U", "--user", "--group"}, 0),
    "env": ({"-u", "-C", "--unset", "--chdir"}, 0),
    "xargs": ({"-I", "-n", "-P", "-d", "-L", "-s", "-E", "-a", "--max-args", "--max-procs", "--delimiter",
               "--arg-file", "--max-lines", "--max-chars", "--eof"}, 0),
    "timeout": ({"-s", "-k", "--signal", "--kill-after"}, 1),
    "nice": ({"-n", "--adjustment"}, 0),
    "ionice": ({"-c", "-n", "-p", "-P", "-u", "--class", "--classdata"}, 0),
    "stdbuf": ({"-i", "-o", "-e", "--input", "--output", "--error"}, 0),
    "flock": ({"-w", "-E", "--timeout", "--wait", "--conflict-exit-code"}, 1),
    "watch": ({"-n", "--interval"}, 0),
    "time": ({"-f", "-o", "--format", "--output"}, 0),
    "exec": ({"-a"}, 0),
    "command": (set(), 0),
    "nohup": (set(), 0),
    "setsid": (set(), 0),
}
SUBSTITUTED = "\x00"  # stands in for the output of $(...) or `...`, which the hook cannot know
SEP = object()


class Refused(Exception):
    pass


def skip_substitution(text, i):
    """Returns the index after the ) closing the ( at text[i]."""
    depth, j, n = 0, i, len(text)
    while j < n:
        c = text[j]
        if c == "\\":
            j += 2
            continue
        if c == "'":
            j = text.find("'", j + 1)
            j = n if j < 0 else j + 1
            continue
        if c == '"':
            j = skip_double_quotes(text, j)
            continue
        if c == "`":
            j = text.find("`", j + 1)
            j = n if j < 0 else j + 1
            continue
        if c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                return j + 1
        j += 1
    return n


def skip_double_quotes(text, i):
    """Returns the index after the " closing the one at text[i]."""
    j, n = i + 1, len(text)
    while j < n and text[j] != '"':
        if text[j] == "\\":
            j += 2
        elif text.startswith("$(", j):
            j = skip_substitution(text, j + 1)
        elif text[j] == "`":
            j = text.find("`", j + 1)
            j = n if j < 0 else j + 1
        else:
            j += 1
    return j + 1


def substitutions(text, nested):
    """Adds the scripts of every $( and backtick substitution in text to nested and returns text without them."""
    out, i, n = "", 0, len(text)
    while i < n:
        if text[i] == "\\":
            escaped = text[i + 1:i + 2]  # inside "...", \ escapes only " \ $ ` and newline
            out, i = out + (escaped if escaped in '"\\$`' else "" if escaped == "\n" else "\\" + escaped), i + 2
        elif text.startswith("$(", i):
            end = skip_substitution(text, i + 1)
            nested.append(text[i + 2:end - 1])
            out, i = out + SUBSTITUTED, end
        elif text[i] == "`":
            end = text.find("`", i + 1)
            end = n if end < 0 else end
            nested.append(text[i + 1:end])
            out, i = out + SUBSTITUTED, end + 1
        else:
            out, i = out + text[i], i + 1
    return out


def words(command, nested):
    """Splits command into words and SEP markers, as Bash would; substituted scripts go to nested."""
    out, cur, quoted, i, n = [], None, False, 0, len(command)
    redirect, heredocs = None, []

    def flush():
        nonlocal cur, quoted, redirect
        if cur is not None:
            if redirect is None:
                out.append(cur)
            elif redirect.startswith("<<") and redirect != "<<<":
                heredocs.append((cur, redirect == "<<-", quoted))
            redirect = None  # a redirection's target is not an argument
        cur, quoted = None, False

    while i < n:
        c = command[i]
        if c == "\\":
            if command[i + 1:i + 2] != "\n":  # a backslash before a newline continues the line
                cur = (cur or "") + command[i + 1:i + 2]
            i += 2
        elif c == "'":
            end = command.find("'", i + 1)
            end = n if end < 0 else end
            cur, quoted, i = (cur or "") + command[i + 1:end], True, end + 1
        elif c == '"':
            end = skip_double_quotes(command, i)
            cur, quoted, i = (cur or "") + substitutions(command[i + 1:end - 1], nested), True, end
        elif command.startswith("$(", i):
            end = skip_substitution(command, i + 1)
            nested.append(command[i + 2:end - 1])
            cur, i = (cur or "") + SUBSTITUTED, end
        elif c == "`":
            end = command.find("`", i + 1)
            end = n if end < 0 else end
            nested.append(command[i + 1:end])
            cur, i = (cur or "") + SUBSTITUTED, end + 1
        elif c in " \t\r":
            flush()
            i += 1
        elif c == "#" and cur is None:  # a comment starts only at the start of a word
            end = command.find("\n", i)
            i = n if end < 0 else end
        elif c in "<>" or command.startswith("&>", i):
            if cur is not None and cur.isdigit():  # the file descriptor of 2>
                cur = None
            flush()
            op = re.match(r"&?[<>]+[&|-]?", command[i:]).group(0)
            redirect, i = op, i + len(op)
            if op in {"<", ">"} and command[i:i + 1] == "(":  # process substitution
                end = skip_substitution(command, i)
                nested.append(command[i + 1:end - 1])
                redirect, cur, i = None, (cur or "") + SUBSTITUTED, end
                continue
            descriptor = re.match(r"\d+|-", command[i:]) if op.endswith("&") else None
            if descriptor:  # 2>&1 and >&- name a descriptor, not a file
                redirect, i = None, i + len(descriptor.group(0))
        elif c == "\n":
            flush()
            out.append(SEP)
            i += 1
            for delimiter, tabs, literal in heredocs:  # a heredoc's body follows the line that opened it
                while i < n:
                    end = command.find("\n", i)
                    end = n if end < 0 else end
                    line = command[i:end]
                    i = end + 1
                    if (line.lstrip("\t") if tabs else line) == delimiter:
                        break
                    if not literal:
                        substitutions(line, nested)
            heredocs = []
        elif c in ";&|()":
            flush()
            out.append(SEP)
            i += 1
        else:
            cur, i = (cur or "") + c, i + 1
    flush()
    return out


class Command:
    def __init__(self, text):
        self.calls, self.retargeted = [], False
        self.read(text)

    def read(self, text):
        nested, simple = [], [[]]
        found = words(text, nested)
        for word in found:
            if word is SEP:
                simple.append([])
            else:
                simple[-1].append(word)
        for script in nested:
            self.read(script)
        for cmd in simple:
            self.simple(cmd)

    def assign(self, word):
        if re.match(r"(KUBECONFIG|KUBERC)(\+?=|$)", word):
            self.retargeted = True

    def simple(self, cmd):
        i = 0
        while i < len(cmd) and (ASSIGNMENT.match(cmd[i]) or cmd[i] in KEYWORDS):
            self.assign(cmd[i])
            i += 1
        if i == len(cmd):
            return
        name = os.path.basename(cmd[i])
        if name in {"export", "declare", "typeset", "readonly", "local"}:
            for word in cmd[i + 1:]:
                self.assign(word)
        elif name == "kubectl":
            self.calls.append(cmd[i + 1:])
        elif name == "eval":
            self.read(" ".join(cmd[i + 1:]))
        elif name in SHELLS:
            self.shell(cmd[i + 1:])
        elif name in WRAPPERS:
            self.wrapper(name, cmd[i + 1:])

    def shell(self, args):
        """sh -c takes its script from the first operand after all options."""
        script, j = False, 0
        while j < len(args) and re.match(r"[-+]", args[j]):
            if args[j] == "--":
                j += 1
                break
            if not args[j].startswith("--"):
                script = script or "c" in args[j]
                j += len(re.findall(r"[oO]", args[j]))  # each o and O takes an option name
            j += 1
        if script and j < len(args):
            self.read(args[j])

    def wrapper(self, name, args):
        options, operands = WRAPPERS[name]
        j = 0
        while j < len(args):
            arg = args[j]
            if arg == "--":
                j += 1
                break
            if arg.startswith("-") and len(arg) > 1:
                if name == "command" and arg in {"-v", "-V"}:
                    return  # command -v looks a name up without running it
                if name == "flock" and arg in {"-c", "--command"} or name == "env" and arg in {"-S", "--split-string"}:
                    self.read(" ".join(args[j + 1:j + 2]))
                    return
                j += 1 + takes_value(arg, options)
            elif name == "env" and ASSIGNMENT.match(arg):
                self.assign(arg)
                j += 1
            elif operands:
                operands -= 1
                j += 1
            else:
                break
        if j < len(args):
            if re.search(r"\s", args[j]):  # watch "kubectl get pods"
                self.read(args[j])
            else:
                self.simple(args[j:])


def takes_value(arg, options):
    """Whether a wrapper's option word leaves its value to the next word, as -I, -rI or --max-args do."""
    if arg.startswith("--"):
        return "=" not in arg and arg in options
    for k, letter in enumerate(arg[1:], 1):
        if f"-{letter}" in options:
            return k == len(arg) - 1
    return False


def parse(args, verb):
    """Reads kubectl's flags as pflag does; returns contexts, namespaces and positional arguments."""
    contexts, namespaces, positional = [], [], []
    follow = {"f", "p"} if verb == "logs" else set()  # logs -f and -p are --follow and --previous
    value_letters, bool_letters = VALUE_LETTERS - follow, BOOL_LETTERS | follow
    i, rest = 0, False
    while i < len(args):
        arg = args[i]
        i += 1
        if rest or arg == "-" or not arg.startswith("-"):
            positional.append(arg)
        elif arg == "--":
            if verb in COMMAND_VERBS:
                break
            rest = True
        elif arg.startswith("--"):
            name, eq, value = arg[2:].partition("=")
            if name in REFUSED_FLAGS:
                raise Refused
            if name in VALUE_FLAGS:
                if not eq:
                    value = args[i] if i < len(args) else ""
                    i += 1
                if name == "context":
                    contexts.append(value)
                elif name == "namespace":
                    namespaces.append(value)
            elif not eq and name not in BOOL_FLAGS:
                raise Refused  # kubectl may take the next word as this flag's value
        else:
            for j, letter in enumerate(arg[1:], 1):
                if letter == "n" or letter in value_letters:
                    value = arg[j + 1:]
                    if not value:
                        value = args[i] if i < len(args) else ""
                        i += 1
                    if letter == "n":
                        namespaces.append(value.removeprefix("="))
                    break
                if letter not in bool_letters:
                    raise Refused  # -A, -s, or a letter the hook does not know
    return contexts, namespaces, positional


def judge(args):
    verb = next(iter(parse(args, None)[2]), None)
    contexts, namespaces, positional = parse(args, verb)
    if verb in LOCAL_VERBS:
        if contexts in ([], [CONTEXT]):
            return
        raise Refused
    if verb not in VERBS or verb in DENIED_VERBS or contexts != [CONTEXT] or not namespaces:
        raise Refused
    if not all(NAMESPACE.fullmatch(namespace) for namespace in namespaces):
        raise Refused
    for arg in positional[1:]:
        if verb in {"label", "annotate", "set"} and "=" in arg.split(SUBSTITUTED)[0]:
            continue  # a label, annotation, image or env value, not a resource
        if SUBSTITUTED in arg:
            if verb in POD_VERBS:
                continue
            raise Refused
        if verb == "cp":
            source = re.match(r"([^/:]+)/[^:]*:", arg)  # cp names its pod's namespace as <namespace>/<pod>:
            if source and not NAMESPACE.fullmatch(source.group(1)):
                raise Refused
            continue
        for resource in arg.lower().split(","):
            if CLUSTER_SCOPED.fullmatch(resource.split("/")[0].split(".")[0]):
                raise Refused


def main():
    command = json.load(sys.stdin).get("tool_input", {}).get("command") or ""
    try:
        found = Command(command)
        if found.calls and found.retargeted:
            raise Refused
        for args in found.calls:
            judge(args)
    except Refused:
        print(f"Run kubectl with --context {CONTEXT} and -n tdk-dev-<name> or -n tdk-perf, one plain call per "
              "command: agents use only Tadoku's development namespaces of the shared cluster, never -A, -s, "
              "--server, --as, KUBECONFIG or cluster-scoped resources. Write unknown long flags as --flag=value and "
              f"keep $(...) out of resource and namespace arguments. Blocked: {command}", file=sys.stderr)
        sys.exit(2)


if __name__ == "__main__":
    main()
