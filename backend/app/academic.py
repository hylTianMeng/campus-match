"""Convert profile grades to enrollment years using the campus academic calendar."""
import re
from datetime import datetime, timedelta, timezone

GRADES = ("大一", "大二", "大三", "大四")
PROFILE_GRADES = (*GRADES, "研究生")


def academic_year(day=None):
    day = day or datetime.now(timezone(timedelta(hours=8))).date()
    return day.year - int(day.month < 9)


def enrollment_year(grade, day=None):
    return str(academic_year(day) - GRADES.index(grade))


def display_grade(stored, day=None):
    # Older profiles and seed data also use “2024 级”.
    cohort = re.fullmatch(r"(\d{4})(?:\s*级)?", stored.strip())
    if not cohort:
        return stored
    offset = academic_year(day) - int(cohort[1])
    if offset < 0:
        return "未入学"
    return GRADES[offset] if offset < len(GRADES) else "已毕业"
