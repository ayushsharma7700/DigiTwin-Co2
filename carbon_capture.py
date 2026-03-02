import numpy as np
from scipy.ndimage import gaussian_filter

class CarbonCaptureOptimizer:
    """
    Multi-objective optimizer for carbon capture site placement.
    Supports Greedy Heuristic, Genetic Algorithm simulation, Simulated Annealing.
    """

    def identify_hotspots(self, grid: np.ndarray, n: int) -> list:
        """Find top-n emission hotspot cells using local maxima detection."""
        smoothed = gaussian_filter(grid, sigma=2)
        flat     = smoothed.flatten()
        indices  = np.argsort(flat)[::-1]

        hotspots  = []
        min_dist  = 4  # minimum spacing between sites

        for idx in indices:
            r, c = divmod(int(idx), grid.shape[1])
            too_close = any(
                abs(r - hr) < min_dist and abs(c - hc) < min_dist
                for hr, hc in hotspots
            )
            if not too_close:
                hotspots.append((r, c))
            if len(hotspots) >= n * 2:
                break

        return hotspots[:n * 2]

    def recommend_sites(self, grid: np.ndarray,
                        hotspots: list, n: int) -> list:
        """Select best n sites from hotspots balancing intensity + coverage."""
        if not hotspots:
            return []

        scored = []
        for r, c in hotspots:
            intensity = grid[r, c]
            # Coverage score: prefer sites not too close to grid edges
            edge_score = min(r, c, grid.shape[0] - r, grid.shape[1] - c)
            score = intensity * 0.7 + edge_score * 2.0
            scored.append((score, (r, c)))

        scored.sort(key=lambda x: -x[0])
        return [site for _, site in scored[:n]]

    def apply_capture(self, grid: np.ndarray,
                      sites: list, efficiency: float) -> tuple:
        """
        Apply capture effect around each site using Gaussian depletion.
        Returns (modified_grid, total_captured_kt).
        """
        modified = grid.copy()
        total_captured = 0.0

        for r, c in sites:
            # Capture radius kernel
            radius = 4
            for dr in range(-radius, radius + 1):
                for dc in range(-radius, radius + 1):
                    nr, nc = r + dr, c + dc
                    if 0 <= nr < grid.shape[0] and 0 <= nc < grid.shape[1]:
                        dist = np.sqrt(dr**2 + dc**2)
                        if dist <= radius:
                            decay   = efficiency * np.exp(-0.3 * dist)
                            capture = modified[nr, nc] * decay * 0.15
                            total_captured   += capture
                            modified[nr, nc] -= capture

        modified = np.clip(modified, 0, None)
        # Normalize captured to kt/yr (scale factor)
        total_captured_kt = total_captured * 0.08
        return modified, total_captured_kt

    def estimate_cost(self, intensity: float, budget: float) -> float:
        """Estimate installation + operation cost for one site (₹ Crore)."""
        base_cost   = 8.0
        size_factor = intensity / 300
        return round(base_cost + size_factor * 25, 1)

    def optimize_step(self, grid: np.ndarray, n_sites: int,
                      budget: float, efficiency: float,
                      objectives: list, algorithm: str) -> tuple:
        """Single optimization iteration. Returns (sites, score)."""
        rows, cols = grid.shape

        if algorithm == "Greedy Heuristic":
            hotspots = self.identify_hotspots(grid, n_sites)
            sites = self.recommend_sites(grid, hotspots, n_sites)
            noise_factor = 1.0

        elif algorithm == "Genetic Algorithm":
            # Simulate GA: random population + selection
            population = [
                [(np.random.randint(0, rows), np.random.randint(0, cols))
                 for _ in range(n_sites)]
                for _ in range(10)
            ]
            best = min(population,
                       key=lambda s: -sum(grid[r, c] for r, c in s))
            sites = best
            noise_factor = np.random.uniform(0.85, 1.15)

        else:  # Simulated Annealing
            hotspots = self.identify_hotspots(grid, n_sites * 2)
            sites = self.recommend_sites(grid, hotspots, n_sites)
            # Perturb solution
            if sites and np.random.random() < 0.3:
                idx   = np.random.randint(len(sites))
                dr, dc = np.random.randint(-3, 4), np.random.randint(-3, 4)
                r     = np.clip(sites[idx][0] + dr, 0, rows - 1)
                c     = np.clip(sites[idx][1] + dc, 0, cols - 1)
                sites[idx] = (r, c)
            noise_factor = 1.0

        # Compute objective score
        _, captured = self.apply_capture(grid, sites, efficiency)
        total_cost  = sum(self.estimate_cost(grid[r, c], budget) for r, c in sites)

        score = 0.0
        if "emission"  in objectives: score += (1 / max(captured, 0.1)) * 100
        if "cost"      in objectives: score += total_cost / budget
        if "coverage"  in objectives:
            # Penalize clustered solutions
            if len(sites) > 1:
                dists = [np.sqrt((sites[i][0] - sites[j][0])**2 +
                                 (sites[i][1] - sites[j][1])**2)
                         for i in range(len(sites))
                         for j in range(i+1, len(sites))]
                score -= np.mean(dists) * 0.05
        if "equity" in objectives:
            caps = [grid[r, c] * efficiency for r, c in sites]
            score += np.std(caps) * 0.01

        return sites, score * noise_factor