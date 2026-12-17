from schoolfactors.analysis.norm_teachers import look_up, norm_teachers

BAND = [[1, 22, 1.0], [23, 44, 2.0], [45, 66, 3.0]]
TABLES = {
    "k3_state": BAND, "g45_phbao": BAND, "g68_phbao": BAND, "g912_mag2": BAND,
    "g45_mag2": BAND, "g68_mag2": BAND, "g910_district": BAND, "g1112_district": BAND,
    "g910_csr_phbao": [[1, 110, 1.0]],
}


def row(cat="PHBAO", sixth=False, **grades):
    base = {g: 0 for g in ("tk", "k", *(f"g{i}" for i in range(1, 13)))}
    return base | grades | {"norm_category": cat, "sixth_elem": sixth}


def test_look_up_steps_at_the_band_edge():
    assert [look_up(BAND, n) for n in (0, 1, 22, 23, 500)] == [0, 1, 1, 2, 3]


def test_spare_tk_seats_take_kindergartners():
    # 11 TK students fill a class of 20 with 9 kindergartners, leaving 22 for K-3.
    got = norm_teachers(row(tk=11, k=31), TABLES)
    assert (got["tk"], got["k3"]) == (1, 1)


def test_sixth_grade_counts_with_the_elementary_grades_there():
    assert norm_teachers(row(g5=20, g6=10, sixth=True), TABLES)["g46"] == 2
    assert norm_teachers(row(g5=20, g6=10), TABLES)["g68"] == 1


def test_regular_high_schools_get_class_size_teachers_and_magnets_do_not():
    assert norm_teachers(row(g9=20, g11=20), TABLES)["g912"] == 3
    assert norm_teachers(row("Magnet 2", g9=20, g11=20), TABLES)["g912"] == 2
