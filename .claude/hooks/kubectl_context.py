#!/usr/bin/env python3
"""Claude Code PreToolUse hook for Bash, run by kubectl-context.sh.

Every kubectl call an agent runs names --context homelab-talos-prod and a Tadoku development namespace
(-n tdk-dev-<name> or -n tdk-perf), so agents reach only Tadoku's development namespaces of the shared homelab
production cluster, never its other namespaces or cluster-scoped resources. kubectl config and kubectl kustomize
(local, no cluster access) are exempt. The command is tokenized the way Bash reads it (quotes, escapes, line
continuations, comments, separators, $( and backticks) and each kubectl call's flags are read the way kubectl's
pflag reads them; anything the hook cannot read with certainty is refused.
ponytail: resources are matched by name, so cluster-scoped objects inside an applied file or heredoc are left to
RBAC, and a kubectl reached through a script file is not seen.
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
    r"|vap|vapb|(validating|mutating)admissionpolic(y|ies)|(validating|mutating)admissionpolicybindings?"
    r"|ccnp|ciliumclusterwidenetworkpolic(y|ies)|cn|ciliumnodes?|ciliumidentit(y|ies)|runtimeclass(es)?"
    r"|csidrivers?|csinodes?|vsc|volumesnapshotclass(es)?|volumeattachments?"
)
DENIED_VERBS = {"proxy", "drain", "cordon", "uncordon", "taint", "cluster-info", "certificate"}
LOCAL_VERBS = {"config", "kustomize"}
COMMAND_VERBS = {"exec", "run", "attach", "debug"}  # what follows -- is the container's command
# Flags that aim the call at another cluster or identity, or past namespaces.
REFUSED_FLAGS = {"server", "cluster", "kubeconfig", "kuberc", "user", "token", "username", "password", "raw",
                 "all-namespaces"}
VALUE_FLAGS = {
    "context", "namespace", "output", "selector", "field-selector", "label-columns", "container", "filename",
    "kustomize", "field-manager", "request-timeout", "template", "sort-by", "since", "since-time", "tail",
    "timeout", "patch", "type", "image", "replicas", "from-literal", "from-file", "from-env-file", "overrides",
    "max-log-requests", "revision", "to-revision", "for", "port", "target-port", "name", "chunk-size",
    "grace-period", "limit-bytes", "cascade", "subresource", "env", "labels", "restart", "image-pull-policy",
    "pod-running-timeout", "profile", "target", "copy-to", "as", "as-group", "as-uid", "cache-dir", "v",
}
VALUE_LETTERS = set("olLcfkpv")  # short flags that take a value; -n is read separately, -A and -s are refused
ASSIGNMENT = re.compile(r"[A-Za-z_][A-Za-z0-9_]*=")
KEYWORDS = {"do", "then", "else", "if", "elif", "while", "until", "!", "{", "}"}
WRAPPERS = {"sudo", "env", "timeout", "xargs", "nohup", "watch", "time", "command", "exec", "nice", "stdbuf",
            "ionice", "flock", "parallel", "setsid"}
SHELLS = {"sh", "bash", "zsh", "dash"}
SEPARATORS = set(";&|()`<>\n")
SEP = object()


class Refused(Exception):
    pass


def words(command, nested):
    """Splits command into words and SEP markers; scripts in $( or backticks inside double quotes go to nested."""
    out, cur, i, n = [], None, 0, len(command)

    def flush():
        nonlocal cur
        if cur is not None:
            out.append(cur)
        cur = None

    while i < n:
        c = command[i]
        if c == "\\":
            if command[i + 1:i + 2] != "\n":  # a backslash before a newline continues the line
                cur = (cur or "") + command[i + 1:i + 2]
            i += 2
        elif c == "'":
            end = command.find("'", i + 1)
            end = n if end < 0 else end
            cur, i = (cur or "") + command[i + 1:end], end + 1
        elif c == '"':
            j, text = i + 1, ""
            while j < n and command[j] != '"':
                if command[j] == "\\" and j + 1 < n:
                    j += 1
                text += command[j]
                j += 1
            if "$(" in text or "`" in text:
                nested.append(text.replace("$(", ";").replace("`", ";"))
            cur, i = (cur or "") + text, j + 1
        elif c in " \t\r":
            flush()
            i += 1
        elif c == "#" and cur is None:  # a comment starts only at the start of a word
            end = command.find("\n", i)
            i = n if end < 0 else end
        elif c in SEPARATORS or command.startswith("$(", i):
            flush()
            out.append(SEP)
            i += 2 if c == "$" else 1
        else:
            cur, i = (cur or "") + c, i + 1
    flush()
    return out


def calls(command):
    """Yields the arguments of every kubectl call in command, including those inside shells, eval and wrappers."""
    nested = []
    simple = [[]]
    for word in words(command, nested):
        if word is SEP:
            simple.append([])
        else:
            simple[-1].append(word)
    for script in nested:
        yield from calls(script)
    for cmd in simple:
        yield from calls_in(cmd)


def calls_in(cmd):
    i = 0
    while i < len(cmd) and (ASSIGNMENT.match(cmd[i]) or cmd[i] in KEYWORDS):
        i += 1
    if i == len(cmd):
        return
    name = os.path.basename(cmd[i])
    if name == "kubectl":
        yield cmd[i + 1:]
    elif name == "eval":
        yield from calls(" ".join(cmd[i + 1:]))
    elif name in SHELLS:
        for j in range(i + 1, len(cmd) - 1):
            if re.fullmatch(r"-[a-zA-Z]*c[a-zA-Z]*", cmd[j]):
                yield from calls(cmd[j + 1])
                return
    elif name in WRAPPERS:
        for j in range(i + 1, len(cmd)):
            if os.path.basename(cmd[j]) in {"kubectl", "eval"} | SHELLS:
                yield from calls_in(cmd[j:])
                return
            if re.search(r"\s", cmd[j]):  # watch "kubectl get pods"
                yield from calls(cmd[j])


def parse(args, verb):
    """Reads kubectl's flags as pflag does; returns contexts, namespaces and positional arguments."""
    contexts, namespaces, positional = [], [], []
    letters_with_value = VALUE_LETTERS - ({"f", "p"} if verb == "logs" else set())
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
            elif not eq and i < len(args) and re.match(r"-n|--namespace", args[i]):
                raise Refused  # an unknown flag may take the namespace flag as its value
        else:
            for j, letter in enumerate(arg[1:], 1):
                if letter in "As":
                    raise Refused
                if letter == "n" or letter in letters_with_value:
                    value = arg[j + 1:]
                    if not value:
                        value = args[i] if i < len(args) else ""
                        i += 1
                    if letter == "n":
                        namespaces.append(value.removeprefix("="))
                    break
    return contexts, namespaces, positional


def judge(args):
    verb = next(iter(parse(args, None)[2]), None)
    contexts, namespaces, positional = parse(args, verb)
    if verb in LOCAL_VERBS:
        if contexts in ([], [CONTEXT]):
            return
        raise Refused
    if verb in DENIED_VERBS or contexts != [CONTEXT] or not namespaces:
        raise Refused
    if not all(NAMESPACE.fullmatch(namespace) for namespace in namespaces):
        raise Refused
    for arg in positional[1:]:
        source = re.match(r"([^/:]+)/[^:]*:", arg)  # kubectl cp names its pod's namespace as <namespace>/<pod>:
        if source:
            if not NAMESPACE.fullmatch(source.group(1)):
                raise Refused
            continue
        for resource in arg.lower().split(","):
            if CLUSTER_SCOPED.fullmatch(resource.split("/")[0].split(".")[0]):
                raise Refused


def main():
    command = json.load(sys.stdin).get("tool_input", {}).get("command") or ""
    found = list(calls(command))
    try:
        if found and re.search(r"\bKUBECONFIG\b", command):
            raise Refused
        for args in found:
            judge(args)
    except Refused:
        print(f"Run kubectl with --context {CONTEXT} and -n tdk-dev-<name> or -n tdk-perf, one plain call per "
              "command: agents use only Tadoku's development namespaces of the shared cluster, never -A, -s, "
              f"--server, KUBECONFIG or cluster-scoped resources. Blocked: {command}", file=sys.stderr)
        sys.exit(2)


if __name__ == "__main__":
    main()
