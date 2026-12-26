# Only emit numeric fields. Node can print failure details after the duration line.
/^ℹ (tests|pass|fail|cancelled|skipped|todo) [0-9]+$/ {
    totals = totals " " $2 "=" $3
    if (seen[$2]++) duplicate = 1
    if ($2 == "tests") tests = $3
    else outcomes += $3
    lastCount = NR
    count++
}
/^ℹ duration_ms [0-9]+([.][0-9]+)?$/ { duration = NR }
END {
    complete = count == 6 && !duplicate && tests == outcomes && duration > lastCount
    print "### " suite " test totals"
    print (complete ? totals : "Incomplete report. Inspect the test step.")
    print ""
}
