---
title: Fast clangd indexing for Linux
description: My notes on getting clangd to work nicely on the Linux kernel codebase. Includes getting clangd to work when cross-compiling and how to speed up clangd indexing.
---

I ran into two issues when trying to use [clangd] on the Linux codebase:

1. It didn't play nicely with cross-compiling.
2. It took forever (i.e., hours) to index the codebase.

Let's fix those.

[clangd]: https://clangd.llvm.org/

# Getting clangd to work when cross-compiling

First, I noticed that clangd would try to index my project, but every file it
tried to index would produce an error like `Couldn't build compiler instance`.
It turns out this was because I was cross-compiling on an x86_64 host for an ARM64 target.
My `compile_commands.json` file recorded `aarch64-unknown-linux-gnu`
invocations, which included a flag `-mabi=lp64`, as well as a few others, that
[LLVM doesn't understand](https://github.com/clangd/clangd/issues/734).

The solution to this is to build Linux using LLVM instead of GCC.
This is quite easy; just install an LLVM toolchain and `export LLVM=1`.
See <https://docs.kernel.org/kbuild/llvm.html> for more information.

# Speed up indexing

Clangd will [index your entire project][clangd-index] in the
background so it can provide features such as enumerating all references to a
given symbol. Normally this is great, but for a project like the Linux kernel,
it takes a long time (at least on my not-very-powerful computers). At the rate
it was going, it would take several hours to index, meaning I'd have to wait
several hours between opening my editor and having full language server support.

Instead, let's pre-compute the index and save it in a file so clangd doesn't
have to construct it every time it starts up.
Note that this step will still take a long time (as long as it would take clangd
to index the project in the background), but we'll only have to do it once.

To pre-compute the index, we'll use the `clangd-indexer` tool.

[clangd-index]: https://clangd.llvm.org/design/indexing

## Installing `clangd-indexer`

I [use a Podman container](../raspi-linux/) to provide my build environment,
so I added the following to my `Containerfile`:

```dockerfile
FROM docker.io/library/debian:trixie AS clangd-installer
RUN apt-get update && apt-get install -y unzip && rm -rf /var/lib/apt/lists/*
ADD https://github.com/clangd/clangd/releases/download/23.1.0/clangd_indexing_tools-linux-23.1.0.zip /tmp/
RUN cd /tmp && unzip clangd_indexing_tools-linux-23.1.0.zip
RUN mkdir -p /usr/local && mv -t /usr/local /tmp/clangd_23.1.0/bin /tmp/clangd_23.1.0/lib

# ...
FROM docker.io/library/debian:trixie
# ...
COPY --from=clangd-installer /usr/local /usr/local
# ...
```

This will download the extra clangd tools, including `clangd-indexer`, from the
GitHub release, and install them in our container image.

If you're not using a container, you can run those steps manually on your
machine.

## Generating `compile_commands.json`

Just like clangd, `clangd-indexer` uses the `compile_commands.json` file to
figure out how your project is compiled, and thus what files are involved (and
how).

Linux has a Makefile target for this:

```console
$ make -j$(nproc) compile_commands.json
```

## Building the index

Now we can run `clangd-indexer` to generate the index and save it to a file.

```console
$ clangd-indexer --executor=all-TUs compile_commands.json > clangd.idx
```

I don't know what the `--executor=all-TUs` option does, but it's what you use to
build an index from the compile commands database.

> [!NOTE]
> You'll probably want to add `*.idx` to your `.gitignore` or
> `.git/info/exclude` file.

## Get clangd to use the pre-computed index

Create a `.clangd` file with the following contents:

```yaml
Index:
    Background: Skip
    External:
        File: clangd.idx
```

`Background: Skip` tells clangd to skip building the project index in the
background like it would normally do, and `External: { File: clangd.idx }`
defines the external index to use.
