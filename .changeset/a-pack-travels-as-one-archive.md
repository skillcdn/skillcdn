---
"@skillcdn/indexer": patch
---

A pack travels as one archive, and a check gives what it finds as data. `packTar`, `listPackedFiles` and `packFiles` write the files of a directory as a tar archive as they are read, leaving out what a reader of the directory leaves out; `unpackTar` reads one back into a directory, plain or compressed with gzip: ustar, pax extended headers and the GNU long name, regular files and directories only. A link, a device, a FIFO or a sparse file, a path that leaves the pack, two paths that differ only in case, a name not every file system holds, or a size over the limits refuses the whole archive, named entry by entry; `.git` and `node_modules` entries are left out and named. `reviewDirectory` reads a directory as `checkDirectory` does and returns its diagnostics, notes and warnings as data; what `checkDirectory` prints is unchanged.
