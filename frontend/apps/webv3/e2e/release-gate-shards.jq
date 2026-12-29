# Selects the cases of release gate shard $index of $count from the discovered cases ([file, id, project] rows).
# Places files longest first, by their recorded seconds in $weights, onto the least loaded shard, keeping each file
# together, so every shard computes the same split. A file without a recorded time counts as the median file.
($weights[0]) as $w
| ([$w[]] | sort | .[length / 2 | floor]) as $default
| (map(.[0]) | unique | map([., $w[.] // $default]) | sort_by(-.[1], .[0])
  | reduce .[] as [$file, $time] ([[range($count) | 0], []];
    (.[0] | index(min)) as $i
    | .[0][$i] += $time
    | if $i == $index - 1 then .[1] += [$file] else . end)
  | .[1]) as $files
| map(select(.[0] as $file | $files | index($file)))
