import numpy as np
from scipy.ndimage import gaussian_filter

class GridSimulation:
    """
    2D Gaussian dispersion grid simulation for urban CO₂ mapping.
    Simulates emission sources and atmospheric dispersion.
    """

    ZONE_DEFINITIONS = {
        "Industrial":   {"rows": (0, 10),  "cols": (0, 10),  "base": 280, "std": 40},
        "Transport Hub":{"rows": (10, 20), "cols": (0, 15),  "base": 200, "std": 30},
        "Commercial":   {"rows": (0, 15),  "cols": (10, 22), "base": 150, "std": 25},
        "Residential":  {"rows": (15, 30), "cols": (15, 30), "base": 100, "std": 20},
        "Mixed Use":    {"rows": (10, 25), "cols": (18, 30), "base": 130, "std": 22},
        "Green Zone":   {"rows": (20, 30), "cols": (0, 12),  "base": 45,  "std": 12},
    }

    def __init__(self, grid_size: int = 30):
        self.grid_size = grid_size
        np.random.seed(42)

    def generate_emission_grid(self, params: dict) -> np.ndarray:
        """Build the base emission intensity grid."""
        G = np.zeros((self.grid_size, self.grid_size))
        ind = params.get("industrial_factor", 0.7)
        trf = params.get("traffic_factor", 0.7)
        grn = params.get("green_cover", 0.2)
        T   = params.get("temperature", 30)
        pop = params.get("population_million", 10) / 10

        temp_boost = 1 + (T - 25) * 0.015

        for zone, defn in self.ZONE_DEFINITIONS.items():
            r0, r1 = defn["rows"]
            c0, c1 = defn["cols"]
            base, std = defn["base"], defn["std"]

            factor = {
                "Industrial":    ind * 1.4 * temp_boost,
                "Transport Hub": trf * 1.2,
                "Commercial":    (ind + trf) / 2,
                "Residential":   pop * temp_boost,
                "Mixed Use":     (ind + trf + pop) / 3,
                "Green Zone":    (1 - grn) * 0.4,
            }[zone]

            noise = np.random.normal(base * factor, std, (r1 - r0, c1 - c0))
            G[r0:r1, c0:c1] += np.clip(noise, 0, None)

        # Point sources: industrial stacks
        stacks = [(4, 4), (6, 8), (3, 7)]
        for sr, sc in stacks:
            G[sr, sc] += 200 * ind

        # Road network (horizontal + vertical arterials)
        G[14, :] += 60 * trf   # major E-W road
        G[:, 14] += 50 * trf   # major N-S road
        G[7, :15] += 40 * trf  # secondary road

        G = gaussian_filter(G, sigma=0.8)
        return np.clip(G, 0, None)

    def apply_dispersion(self, grid: np.ndarray,
                         wind_speed: float, wind_direction: float) -> np.ndarray:
        """
        Apply Gaussian plume dispersion model.
        Wind shifts the concentration field and smooths it directionally.
        """
        sigma_x = max(1.0, wind_speed * 0.4)
        sigma_y = max(0.5, wind_speed * 0.2)

        dispersed = gaussian_filter(grid, sigma=[sigma_y, sigma_x])

        # Wind advection: shift grid in wind direction
        angle_rad = np.radians(wind_direction)
        shift_x   = int(np.cos(angle_rad) * wind_speed * 0.3)
        shift_y   = int(np.sin(angle_rad) * wind_speed * 0.3)

        dispersed = np.roll(dispersed, shift_y, axis=0)
        dispersed = np.roll(dispersed, shift_x, axis=1)

        # Add turbulent diffusion
        turbulence = np.random.normal(0, wind_speed * 2, dispersed.shape)
        dispersed  = np.clip(dispersed + turbulence, 0, None)

        return dispersed

    def get_zone_stats(self, grid: np.ndarray) -> list:
        """Return per-zone statistics."""
        stats = []
        for zone, defn in self.ZONE_DEFINITIONS.items():
            r0, r1 = defn["rows"]
            c0, c1 = defn["cols"]
            sub = grid[r0:r1, c0:c1]
            stats.append({
                "name": zone,
                "avg":  float(sub.mean()),
                "peak": float(sub.max()),
                "area": (r1 - r0) * (c1 - c0),
            })
        return stats

    def get_zone_labels(self) -> dict:
        return {z: d for z, d in self.ZONE_DEFINITIONS.items()}

    def get_zone_emissions(self, grid: np.ndarray) -> list:
        """Return average emission per zone for bar chart."""
        return [self.get_zone_stats(grid)[i]["avg"]
                for i in range(len(self.ZONE_DEFINITIONS))]