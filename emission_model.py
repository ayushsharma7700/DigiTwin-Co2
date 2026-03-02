import numpy as np
import pandas as pd

class EmissionModel:
    """
    Physics-based CO₂ emission model for urban areas.
    Covers industrial, transport, residential, commercial, waste sectors.
    """

    SECTOR_COEFFICIENTS = {
        "Industrial":   {"base": 85.0,  "temp_sens": 0.8,  "humidity_sens": -0.2},
        "Transport":    {"base": 65.0,  "temp_sens": 0.4,  "humidity_sens": -0.1},
        "Residential":  {"base": 30.0,  "temp_sens": 1.2,  "humidity_sens": 0.1},
        "Commercial":   {"base": 22.0,  "temp_sens": 0.6,  "humidity_sens": -0.05},
        "Waste":        {"base": 12.0,  "temp_sens": 1.5,  "humidity_sens": 0.3},
        "Agriculture":  {"base": 8.0,   "temp_sens": 0.3,  "humidity_sens": 0.5},
    }

    def compute_total_emissions(self, params: dict) -> float:
        """Returns total annual CO₂ emissions in kt/yr."""
        breakdown = self.get_emission_breakdown(params)
        return sum(breakdown.values())

    def get_emission_breakdown(self, params: dict) -> dict:
        """Per-sector CO₂ emissions in kt/yr."""
        T   = params.get("temperature", 30)
        H   = params.get("humidity", 60)
        pop = params.get("population_million", 10)
        ind = params.get("industrial_factor", 0.7)
        trf = params.get("traffic_factor", 0.7)
        grn = params.get("green_cover", 0.2)

        T_norm = (T - 25) / 25
        H_norm = (H - 50) / 100
        pop_scale = pop / 10

        breakdown = {}
        coeff = self.SECTOR_COEFFICIENTS

        breakdown["Industrial"]  = (coeff["Industrial"]["base"]  * ind
                                    * (1 + coeff["Industrial"]["temp_sens"] * T_norm)
                                    * pop_scale)
        breakdown["Transport"]   = (coeff["Transport"]["base"]   * trf
                                    * (1 + coeff["Transport"]["temp_sens"] * T_norm)
                                    * pop_scale)
        breakdown["Residential"] = (coeff["Residential"]["base"]
                                    * (1 + coeff["Residential"]["temp_sens"] * T_norm)
                                    * pop_scale * (1 - grn * 0.3))
        breakdown["Commercial"]  = (coeff["Commercial"]["base"]
                                    * (1 + coeff["Commercial"]["temp_sens"] * T_norm)
                                    * pop_scale)
        breakdown["Waste"]       = (coeff["Waste"]["base"]
                                    * (1 + coeff["Waste"]["temp_sens"] * T_norm)
                                    * pop_scale)
        breakdown["Agriculture"] = (coeff["Agriculture"]["base"]
                                    * (1 + coeff["Agriculture"]["humidity_sens"] * H_norm)
                                    * pop_scale * 0.5)

        # Green cover acts as a carbon sink
        sink = sum(breakdown.values()) * grn * 0.12
        breakdown["Green Sink"] = -sink

        return {k: max(0, v) for k, v in breakdown.items()}

    def generate_time_series(self, params: dict, days: int = 365) -> dict:
        """Generate synthetic daily emission time series."""
        base = self.compute_total_emissions(params) / 365
        t    = np.arange(days)

        # Seasonal (winter peaks, monsoon dip)
        seasonal  = 1.0 + 0.25 * np.sin(2 * np.pi * t / 365 - np.pi / 2)
        # Weekly cycle
        weekly    = 1.0 + 0.08 * np.sin(2 * np.pi * t / 7)
        # Random noise
        noise     = np.random.normal(1.0, 0.05, days)

        daily = base * seasonal * weekly * noise

        # Rolling 30-day average
        rolling30 = pd.Series(daily).rolling(30, center=True).mean().dropna().values

        # Monthly averages
        monthly_avg = [daily[i*30:(i+1)*30].mean() for i in range(12)]

        # Synthetic temperature series
        temps = params.get("temperature", 30) + 8 * np.sin(2 * np.pi * t / 365) + np.random.normal(0, 2, days)

        return {
            "daily":     daily.tolist(),
            "rolling30": rolling30.tolist(),
            "seasonal":  monthly_avg,
            "temps":     temps.tolist(),
        }

    def compute_aqi_index(self, net_emission_kt: float, population_million: float) -> dict:
        """Convert emissions to AQI-like index."""
        density = net_emission_kt / max(population_million, 0.1)
        aqi     = min(500, int(density * 18 + 40))
        if aqi < 50:
            category, color = "Good", "#68d391"
        elif aqi < 100:
            category, color = "Moderate", "#f6e05e"
        elif aqi < 150:
            category, color = "Unhealthy (Sensitive)", "#f6ad55"
        elif aqi < 200:
            category, color = "Unhealthy", "#fc8181"
        elif aqi < 300:
            category, color = "Very Unhealthy", "#b794f4"
        else:
            category, color = "Hazardous", "#e53e3e"
        return {"aqi": aqi, "category": category, "color": color}