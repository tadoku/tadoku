"""Shell reading for check_repo_rules.py."""

import re


def shell_code(line):
    """The line with quoted text blanked, keeping commands inside "$(…)" and backticks."""
    out, stack, i = [], [], 0
    while i < len(line):
        c, top = line[i], stack[-1] if stack else None
        if top == "'":
            if c in "'\n":
                out.append(c)
            if c == "'":
                stack.pop()
        elif c == "\\":
            out.append(line[i:i + 2] if top != '"' else "\n" * (line[i + 1:i + 2] == "\n"))
            i += 1
        elif c == "\n":
            out.append(c)
        elif top == '"' and c == '"' or top == "`" and c == "`" or top == "(" and c == ")":
            stack.pop()
            out.append(c)
        elif line.startswith("$(", i):
            stack.append("(")
            out.append("$(")
            i += 1
        elif c == "`" or top != '"' and c in "'\"":
            stack.append(c)
            out.append(c)
        elif top != '"':
            out.append(c)
        i += 1
    return "".join(out)


def shell_lines(text):
    """(line number, code) for each logical line of a script: quotes may span lines, heredoc bodies are data, and a
    line ending in a backslash joins the next."""
    kept, terminator = [], None
    for line in text.splitlines():
        kept.append("" if terminator else line)
        if terminator:
            terminator = None if line.strip() == terminator else terminator
        else:
            heredoc = re.search(r"(?<!<)<<-?\s*['\"]?(\w+)", line)
            terminator = heredoc[1] if heredoc else None
    logical, pending, start = [], "", 0
    for number, line in enumerate(shell_code("\n".join(kept)).split("\n"), 1):
        start = start if pending else number
        if line.endswith("\\"):
            pending += line[:-1] + " "
            continue
        logical.append((start, pending + line))
        pending = ""
    return logical
