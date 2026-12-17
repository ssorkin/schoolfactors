from schoolfactors.analysis.lausd_budget_export import norm_closures, required_positions

CUR = {
    "norms": {
        "admin_elementary": [[1, 1099, 1.0], [1100, 9999, 2.0]],
        "admin_secondary": [[1, 799, 1.0], [800, 9999, 2.0]],
        "clerical_elementary": [[1, 849, 2.0], [850, 9999, 3.0]],
        "clerical_middle": [[1, 800, 2.0], [801, 9999, 3.0]],
        "clerical_high": [[1, 800, 2.0], [801, 9999, 3.0]],
    },
    "staffing_rules": {
        "counselor_ratio": {"m": [450, 400], "h": [375, 335]},
        "community_rep_phases": [[2, 3], [4, 5]],
        "supervision": 20,
    },
    "jobs": {"other_classified": {"funds": {"gf_unres": {"avg_cost": 50000}}}},
}


def school(level, n, quintile=1, special=False):
    return {"level": level, "enr28": n, "pre": 0, "quintile": quintile, "special": special}


def test_norm_closures_count_only_schools_inside_the_moved_band():
    schools = [school("h", 750), school("h", 900), school("e", 800), school("e", 300)]
    assert norm_closures(schools, CUR) == {"administrators": 1.0, "clerical": 2.0}


def test_required_positions_follow_the_ratio_and_the_phases():
    # 503 students: one counselor at 375 (up to 562), two at 335 (over 502).
    schools = [school("h", 503, quintile=2), school("e", 250, quintile=3),
               school("e", 150, quintile=3), school("e", 400, quintile=5)]
    out = required_positions(schools, CUR)
    assert out["counseling"][0] == 1
    assert out["other_classified"] == [400 + 1.5, 0.75, 0]
