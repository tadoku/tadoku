"""check_repo_rules.py's PostgreSQL pin rule: every PostgreSQL image is build-bazel.yaml's."""

import re

# A digest-pinned image, or a version tag; not a host:port such as postgres:5432.
IMAGE = re.compile(r"(?<![\w.@-])(?:[\w.-]+/)*postgres(?::[\w.-]+)?@sha256:\w+"
                   r"|(?<![\w.@-])(?:[\w.-]+/)*postgres:\d{1,2}(?:\.\d+)*(?:-[\w.]+)?(?![\w.@:-])")


def postgres_pins(files, read, pin):
    """Errors for each PostgreSQL image in files that is not pin (build-bazel.yaml's, as postgres:<tag>@<digest>)."""
    errors = []
    for path in files:
        if path.startswith("tools/ci/check_repo_rules"):  # its fixtures
            continue
        text, want = read(path), pin
        found = [re.sub(r"^.*/", "", image) for image in IMAGE.findall(text)]
        if path == "MODULE.bazel":  # the tenant image's base; gopolicy's dev-image-pin wants a major-version tag
            want = re.sub(r":(\d+)[^@]*@", r":\1@", pin)
            pulls = [dict(re.findall(r'(\w+) = "([^"]*)"', pull)) for pull in re.findall(r"oci\.pull\(([^)]*)\)", text)]
            found += [f"postgres:{p.get('tag')}@{p.get('digest')}" for p in pulls
                      if p.get("image", "").endswith("/library/postgres")]
        errors += [f"{path}: pins {image}; every PostgreSQL image is build-bazel.yaml's {want}, the version "
                   "production runs. Change them together." for image in found if image != want]
    return errors
