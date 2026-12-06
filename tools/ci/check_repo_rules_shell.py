"""Shell reading for check_repo_rules.py."""


def shell_code(line):
    """The line with quoted text blanked, keeping commands inside "$(…)" and backticks."""
    out, stack, i = [], [], 0
    while i < len(line):
        c, top = line[i], stack[-1] if stack else None
        if top == "'":
            if c == "'":
                stack.pop()
                out.append(c)
        elif c == "\\":
            if top != '"':
                out.append(line[i:i + 2])
            i += 1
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
