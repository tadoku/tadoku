"""Runs TLC over a TLA+ model as a Bazel test."""

load("@rules_shell//shell:sh_test.bzl", "sh_test")

_JAVA_RUNTIME = "@rules_java//toolchains:current_java_runtime"
_TLA2TOOLS = "@tla2tools//file"

def _config_error(name, spec, config, size, tags, timeout, violation):
    """Returns why a tlc_test's arguments break the model conventions, or None."""
    model = spec[:-len(".tla")]
    if config != model + ".cfg" and not config.startswith(model + "_"):
        return "%s: a %s configuration is %s.cfg or %s_<purpose>.cfg, not %s" % (name, spec, model, model, config)
    if violation not in [None, "known", "accepted"]:
        return "%s: violation must be \"known\" or \"accepted\"" % name
    if violation == "known" and "manual" in tags:
        return "%s: a known violation runs in CI so its fix turns the target red; drop the manual tag" % name
    manual = "manual" in tags or violation == "accepted"
    if (size != "small" or timeout) and not manual:
        return "%s: a tlc_test with a larger size or timeout must be tagged manual so CI stays fast" % name
    if manual and config == model + ".cfg":
        return "%s: a manual configuration is %s_<purpose>.cfg; %s.cfg is the CI one" % (name, model, model)
    return None

def tlc_test(name, spec, config, size = "small", tags = [], violation = None, **kwargs):
    """Fails when TLC finds a violated invariant, property or deadlock in spec under config.

    A model outside CI's small budget must be tagged manual and use a <Spec>_<purpose>.cfg configuration. The cpu:2
    tag counts TLC's two worker threads in local runs; Bazel ignores it under --local_test_jobs.

    Args:
      violation: "known" for a property the code breaks until a fix lands: the target runs in CI and passes only while
        TLC reports a violation, so the fix turns it red until the property moves into the CI configuration.
        "accepted" for a property the code breaks by design: the target is manual.
    """
    error = _config_error(name, spec, config, size, tags, "timeout" in kwargs, violation)
    if error:
        fail(error)
    if violation == "accepted":
        tags = tags + ["manual"]

    sh_test(
        name = name,
        size = size,
        srcs = ["tlc_test.sh"],
        args = [
            "$(JAVA_ROOTPATH)",
            "$(rootpath %s)" % _TLA2TOOLS,
            "$(rootpath %s)" % spec,
            "$(rootpath %s)" % config,
        ] + (["known-violation"] if violation == "known" else []),
        data = [
            _JAVA_RUNTIME,
            _TLA2TOOLS,
            spec,
            config,
        ],
        tags = tags + ["cpu:2"],
        toolchains = [_JAVA_RUNTIME],
        **kwargs
    )

def tlc_conventions_selftest():
    """Fails loading the package when _config_error accepts a violating fixture or rejects an allowed one."""
    cases = [
        # name, spec, config, size, tags, timeout, violation, want error
        ("ci", "M.tla", "M.cfg", "small", [], False, None, False),
        ("ci purpose", "M.tla", "M_two.cfg", "small", [], False, None, False),
        ("manual", "M.tla", "M_large.cfg", "medium", ["manual"], False, None, False),
        ("known", "M.tla", "M_gap.cfg", "small", [], False, "known", False),
        ("accepted", "M.tla", "M_dup.cfg", "small", [], False, "accepted", False),
        ("other model", "M.tla", "N.cfg", "small", [], False, None, True),
        ("prefix only", "M.tla", "Mlarge.cfg", "small", [], False, None, True),
        ("manual ci config", "M.tla", "M.cfg", "medium", ["manual"], False, None, True),
        ("large in ci", "M.tla", "M_large.cfg", "medium", [], False, None, True),
        ("timeout in ci", "M.tla", "M_large.cfg", "small", [], True, None, True),
        ("known manual", "M.tla", "M_gap.cfg", "small", ["manual"], False, "known", True),
        ("unknown violation", "M.tla", "M_gap.cfg", "small", [], False, "yes", True),
    ]
    for case in cases:
        error = _config_error(*case[:7])
        if (error != None) != case[7]:
            fail("tlc_test convention case %r: error %r" % (case[0], error))
