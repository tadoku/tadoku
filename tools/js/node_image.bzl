"""Images for TypeScript services."""

load("@aspect_rules_js//js:defs.bzl", "js_image_layer")
load("@rules_oci//oci:defs.bzl", "oci_image", "oci_load", "oci_push")
load("@rules_pkg//pkg:tar.bzl", "pkg_tar")

def node_image(name, binary, entry_point, exposed_ports = []):
    """Packages a js_binary as a linux/amd64 distroless image, plus :load and :push.

    The image runs the binary's entry_point with the Bazel-pinned Node from its
    runfiles, without the js_binary shell launcher, because distroless has no
    shell. It is published as ghcr.io/tadoku/tadoku/<binary name>, so name the
    binary after the service. List :load and :push in //:load_images and
    //:push_images.

    For dev-cli, :cli_image adds a shell and /<binary name>, which starts the
    same command, and :cli_push pushes it to the repository and tag dev-cli
    supplies.
    """
    label = native.package_relative_label(binary)
    repository = "ghcr.io/tadoku/tadoku/" + label.name

    js_image_layer(
        name = name + "_layers",
        binary = binary,
        platform = "@rules_go//go/toolchain:linux_amd64",
        root = "/app",
    )

    runfiles = "/app/%s/%s.runfiles" % (label.package, label.name)
    node = "%s/%s/bin/nodejs/bin/node" % (runfiles, Label("@nodejs_linux_amd64").repo_name)
    entrypoint = [
        node,
        "--preserve-symlinks-main",
        "%s/_main/%s/%s" % (runfiles, label.package, entry_point),
    ]
    oci_image(
        name = name,
        base = "@distroless_cc_linux_amd64",
        entrypoint = entrypoint,
        exposed_ports = exposed_ports,
        tars = [":" + name + "_layers"],
        user = "nonroot",
        workdir = runfiles + "/_main",
    )

    oci_load(
        name = "load",
        image = ":" + name,
        repo_tags = [
            repository + ":latest",
            "bazel/%s:latest" % label.package,
        ],
        visibility = ["//visibility:public"],
    )

    oci_push(
        name = "push",
        image = ":" + name,
        remote_tags = [
            "latest",
            "prod",
        ],
        repository = repository,
        visibility = ["//visibility:public"],
    )

    native.genrule(
        name = name + "_cli_launcher",
        outs = [name + "_cli/" + label.name],
        cmd = "printf '#!/bin/sh\\nexec %s \"$$@\"\\n' > $@" % " ".join(entrypoint),
    )

    pkg_tar(
        name = name + "_cli_launcher_layer",
        srcs = [":" + name + "_cli_launcher"],
        mode = "0755",
    )

    # Writable development runtime: dev-cli's supervisor needs a shell.
    oci_image(
        name = "cli_image",
        base = "@tadoku_dev_node22_linux_amd64",
        entrypoint = ["/" + label.name],
        tars = [
            ":" + name + "_layers",
            ":" + name + "_cli_launcher_layer",
        ],
        user = "65532:65532",
        workdir = runfiles + "/_main",
    )

    oci_push(
        name = "cli_push",
        image = ":cli_image",
    )
