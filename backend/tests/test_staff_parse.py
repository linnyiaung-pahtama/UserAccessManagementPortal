import csv
import io

import openpyxl
import pytest

from app.staff import parse_staff_file

HEADER = ["No", "Employee No. (new)", "Employee Name", "Position / Job Title",
          "Organization Unit/ Department", "Work Location", "Employee No. (old)",
          "Sub Department", "Email"]
HEAD = HEADER


def xlsx(rows):
    wb = openpyxl.Workbook()
    ws = wb.active
    for r in rows:
        ws.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def csv_bytes(rows):
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(HEAD)
    w.writerows(rows)
    return buf.getvalue().encode("utf-8")


def test_number_cells_keep_leading_zeros():  # Excel cell 70001
    rows, problems = parse_staff_file("s.xlsx", xlsx([HEADER, [1, 70001, "Mya", "Clerk", "Ops", "YGN", "E1", "Ops", "#N/A"]]))
    assert rows[0].employee_no == "00070001" and rows[0].email is None and problems == []
    assert rows[0].old_employee_no == "E1" and rows[0].department == "Ops"


def test_csv_with_bom_and_burmese():
    data = ("﻿" + ",".join(HEADER) + "\n1,00070002,မြမြ,Clerk,Ops,YGN,,Ops,Mya@Pahtama.com\n").encode("utf-8")
    rows, _ = parse_staff_file("s.csv", data)
    assert rows[0].name == "မြမြ" and rows[0].email == "mya@pahtama.com" and rows[0].old_employee_no is None


def test_blank_rows_skipped_and_problems_reported():
    rows, problems = parse_staff_file("s.csv", csv_bytes([
        ["1", "00070003", "A", "", "", "", "", "", "a@pahtama.com"],
        ["", "", "", "", "", "", "", "", ""],
        ["2", "123", "B", "", "", "", "", "", "#N/A"],
        ["3", "00070004", "C", "", "", "", "", "", "c at pahtama.com"],
        ["4", "00070005", "D", "", "", "", "", "", "a@pahtama.com"]]))
    assert [r.employee_no for r in rows] == []  # 00070003 and 00070005 share an email
    assert {p.employee_no for p in problems} == {"00070003", "123", "00070004", "00070005"}
    assert {p.employee_no: p.row for p in problems}["123"] == 4  # header is line 1


def test_email_domain_rule_is_optional(monkeypatch):
    from app.config import settings
    data = csv_bytes([["1", "00070007", "E", "", "", "", "", "", "e@partner.example"]])
    rows, problems = parse_staff_file("s.csv", data)  # default: any domain
    assert [r.email for r in rows] == ["e@partner.example"] and problems == []
    monkeypatch.setattr(settings, "allowed_email_domain", "pahtama.com")
    rows, problems = parse_staff_file("s.csv", data)
    assert rows == [] and problems[0].message == "Email must end with @pahtama.com"


def test_duplicate_employee_no_flags_every_row():
    rows, problems = parse_staff_file("s.csv", csv_bytes([
        ["1", "00070006", "A", "", "", "", "", "", ""],
        ["2", "00070006", "B", "", "", "", "", "", ""],
        ["3", "00070007", "C", "", "", "", "", "", ""]]))
    assert [r.employee_no for r in rows] == ["00070007"]
    assert [p.row for p in problems] == [2, 3]


def test_header_match_ignores_case_and_spaces_and_empty_email_is_none():
    data = b"employee  no. (new),EMPLOYEE NAME,email\n00070008,A,\n"
    rows, problems = parse_staff_file("s.csv", data)
    assert rows[0].email is None and rows[0].position == "" and problems == []


def test_missing_column_is_an_error():
    with pytest.raises(ValueError, match="Employee No. \(new\)"):
        parse_staff_file("s.csv", b"Name,Email\nA,a@pahtama.com\n")


def test_unknown_extension_is_an_error():
    with pytest.raises(ValueError):
        parse_staff_file("s.pdf", b"x")


def test_duplicate_with_one_bad_email_flags_both():
    rows, problems = parse_staff_file("s.csv", csv_bytes([
        ["1", "00070006", "A", "", "", "", "", "", "a@pahtama.com"],
        ["2", "00070006", "B", "", "", "", "", "", "b@gmail.com"]]))
    assert rows == [] and [p.row for p in problems] == [2, 3]


def test_corrupt_file_is_value_error():
    with pytest.raises(ValueError):
        parse_staff_file("x.xlsx", b"garbage bytes")
