"""Configurable regional map packs and verified 8-state NER boundaries."""

from dataclasses import dataclass

# Verified against geoBoundaries IND ADM1 (CC BY 4.0)
NER_STATES: tuple[str, ...] = (
    "Arunachal Pradesh",
    "Assam",
    "Manipur",
    "Meghalaya",
    "Mizoram",
    "Nagaland",
    "Sikkim",
    "Tripura",
)

ALL_HUBS: dict[str, tuple[float, float]] = {
    "Guwahati": (91.7458, 26.1445),
    "Shillong": (91.8933, 25.5788),
    "Silchar": (92.7789, 24.8333),
    "Dimapur": (93.7266, 25.9091),
    "Kohima": (94.1086, 25.6751),
    "Imphal": (93.9368, 24.8170),
    "Aizawl": (92.7176, 23.7271),
    "Agartala": (91.2868, 23.8315),
    "Gangtok": (88.6138, 27.3314),
    "Itanagar": (93.6053, 27.0844),
    "Dibrugarh": (94.9120, 27.4728),
}

CORRIDOR_BOUNDS: tuple[float, float, float, float] = (90.9, 23.2, 94.65, 26.65)
NER_FULL_BOUNDS: tuple[float, float, float, float] = (88.0, 21.9, 97.5, 29.5)


@dataclass(frozen=True, slots=True)
class RegionPack:
    id: str
    name: str
    states: tuple[str, ...]
    bounds: tuple[float, float, float, float]
    geofabrik_zones: tuple[str, ...]
    hubs: tuple[str, ...]
    description: str


REGION_PACKS: dict[str, RegionPack] = {
    "ner-all": RegionPack(
        id="ner-all",
        name="North Eastern Region (All 8 States)",
        states=NER_STATES,
        bounds=NER_FULL_BOUNDS,
        geofabrik_zones=("north-eastern-zone", "eastern-zone"),
        hubs=tuple(ALL_HUBS),
        description="Complete 8-state NER coverage including Sikkim, the Seven Sisters, and the North Bengal NH-10/NH-27 connector.",
    ),
    "ner-central-corridor": RegionPack(
        id="ner-central-corridor",
        name="Central NER Demonstration Corridor",
        states=("Assam", "Meghalaya", "Manipur", "Mizoram", "Nagaland", "Tripura"),
        bounds=CORRIDOR_BOUNDS,
        geofabrik_zones=("north-eastern-zone",),
        hubs=("Guwahati", "Shillong", "Silchar", "Dimapur", "Kohima", "Imphal", "Aizawl"),
        description="Original demonstration corridor (Guwahati-Shillong-Silchar-Dimapur-Kohima-Imphal-Aizawl).",
    ),
    "arunachal-pradesh": RegionPack(
        id="arunachal-pradesh",
        name="Arunachal Pradesh",
        states=("Arunachal Pradesh",),
        bounds=(91.50, 26.60, 97.45, 29.50),
        geofabrik_zones=("north-eastern-zone",),
        hubs=("Itanagar",),
        description="Arunachal Pradesh state map pack.",
    ),
    "assam": RegionPack(
        id="assam",
        name="Assam",
        states=("Assam",),
        bounds=(89.65, 24.10, 96.05, 28.00),
        geofabrik_zones=("north-eastern-zone",),
        hubs=("Guwahati", "Silchar", "Dibrugarh"),
        description="Assam state map pack.",
    ),
    "manipur": RegionPack(
        id="manipur",
        name="Manipur",
        states=("Manipur",),
        bounds=(92.95, 23.80, 94.78, 25.72),
        geofabrik_zones=("north-eastern-zone",),
        hubs=("Imphal",),
        description="Manipur state map pack.",
    ),
    "meghalaya": RegionPack(
        id="meghalaya",
        name="Meghalaya",
        states=("Meghalaya",),
        bounds=(89.80, 25.00, 92.85, 26.15),
        geofabrik_zones=("north-eastern-zone",),
        hubs=("Shillong",),
        description="Meghalaya state map pack.",
    ),
    "mizoram": RegionPack(
        id="mizoram",
        name="Mizoram",
        states=("Mizoram",),
        bounds=(92.22, 21.90, 93.48, 24.55),
        geofabrik_zones=("north-eastern-zone",),
        hubs=("Aizawl",),
        description="Mizoram state map pack.",
    ),
    "nagaland": RegionPack(
        id="nagaland",
        name="Nagaland",
        states=("Nagaland",),
        bounds=(93.30, 25.18, 95.28, 27.06),
        geofabrik_zones=("north-eastern-zone",),
        hubs=("Dimapur", "Kohima"),
        description="Nagaland state map pack.",
    ),
    "sikkim": RegionPack(
        id="sikkim",
        name="Sikkim",
        states=("Sikkim",),
        bounds=(88.00, 27.05, 88.95, 28.15),
        geofabrik_zones=("north-eastern-zone",),
        hubs=("Gangtok",),
        description="Sikkim state map pack (sourced from Geofabrik India North-Eastern Zone).",
    ),
    "tripura": RegionPack(
        id="tripura",
        name="Tripura",
        states=("Tripura",),
        bounds=(91.12, 22.90, 92.36, 24.55),
        geofabrik_zones=("north-eastern-zone",),
        hubs=("Agartala",),
        description="Tripura state map pack.",
    ),
}


def get_region_pack(pack_id: str) -> RegionPack:
    if pack_id not in REGION_PACKS:
        raise ValueError(f"Unknown region pack '{pack_id}'. Valid packs: {', '.join(sorted(REGION_PACKS))}")
    return REGION_PACKS[pack_id]
