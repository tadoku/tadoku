"""Images for TypeScript services."""

load("@aspect_rules_js//js:defs.bzl", "js_image_layer")
load("@rules_oci//oci:defs.bzl", "oci_image", "oci_load", "oci_push")

def node_image(name, binary, entry_point, exposed_ports = []):
    """Packages a js_binary as a linux/amd64 distroless image, plus :load and :push.

    The image runs the binary's entry_point with the Bazel-pinned Node from its
    runfiles, without the js_binary shell launcher, because distroless has no
    shell. It is published as ghcr.io/tadoku/tadoku/<binary name>, so name the
    binary after the service. List :load and :push in //:load_images and
    //:push_images.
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
    oci_image(
        name = name,
        base = "@distroless_cc_linux_amd64",
        entrypoint = [
            node,
            "--preserve-symlinks-main",
            "%s/_main/%s/%s" % (runfiles, label.package, entry_point),
        ],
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
