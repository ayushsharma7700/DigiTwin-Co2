import streamlit as st
import numpy as np
import pandas as pd
import plotly.graph_objects as go
import plotly.express as px
from plotly.subplots import make_subplots
from datetime import datetime, timedelta
import time

from emission_model import EmissionModel
from grid_simulation import GridSimulation
from carbon_capture import CarbonCaptureOptimizer

st.set_page_config(
    page_title="Digital Twin – CO₂ Urban Emission Modeling",
    page_icon="🌍",
    layout="wide",
    initial_sidebar_state="expanded"
)

st.markdown("""
<style>
    .main { background-color: #0e1117; }
    div[data-testid="stMetric"] {
        background: #1e2537; border-radius: 10px;
        padding: 12px; border: 1px solid #2d3748;
    }
    .stButton > button {
        background: linear-gradient(135deg, #667eea, #764ba2);
        color: white; border: none; border-radius: 8px;
        padding: 10px 24px; font-weight: 600; width: 100%;
    }
</style>
""", unsafe_allow_html=True)

# ── Session state ──────────────────────────────────────────────────────────────
for k, v in [
    ("grid_sim", GridSimulation(30)),
    ("emission_model", EmissionModel()),
    ("optimizer", CarbonCaptureOptimizer()),
    ("optimized", False),
    ("capture_sites", []),
    ("time_step", 0),
]:
    if k not in st.session_state:
        st.session_state[k] = v

# ── Header ─────────────────────────────────────────────────────────────────────
st.markdown("""
<div style='text-align:center;padding:20px 0 10px;'>
  <h1 style='background:linear-gradient(90deg,#667eea,#f093fb,#f5576c);
             -webkit-background-clip:text;-webkit-text-fill-color:transparent;
             font-size:2.4rem;font-weight:800;margin:0;'>
    🌍 Digital Twin — CO₂ Emission Modeling & Carbon Capture Optimization
  </h1>
  <p style='color:#a0aec0;font-size:1rem;margin-top:6px;'>
    Real-time Urban Carbon Platform | National Hackathon Edition
  </p>
</div><hr style='border-color:#2d3748;margin-bottom:20px;'>
""", unsafe_allow_html=True)

# ── Sidebar ────────────────────────────────────────────────────────────────────
with st.sidebar:
    st.markdown("## ⚙️ Simulation Controls")
    city = st.selectbox("🏙️ City Profile", [
        "Mumbai","Delhi","Bangalore","Chennai","Kolkata","Hyderabad","Custom"
    ])
    profiles = {
        "Mumbai":    (20.7,0.72,0.85,0.18), "Delhi":     (32.9,0.88,0.92,0.10),
        "Bangalore": (13.2,0.65,0.78,0.32), "Chennai":   (11.5,0.70,0.74,0.22),
        "Kolkata":   (15.1,0.80,0.82,0.15), "Hyderabad": (10.5,0.68,0.71,0.28),
        "Custom":    (10.0,0.60,0.70,0.25),
    }
    pop_d, ind_d, trf_d, grn_d = profiles[city]

    st.markdown("### 🏭 Emission Parameters")
    industrial_factor  = st.slider("Industrial Activity",  0.0, 1.0, ind_d, 0.05)
    traffic_factor     = st.slider("Traffic Density",      0.0, 1.0, trf_d, 0.05)
    population_million = st.slider("Population (M)",       1.0, 35.0, pop_d, 0.5)
    green_cover        = st.slider("Green Cover (%)",      0.0, 0.5,  grn_d, 0.01)

    st.markdown("### 🌬️ Weather")
    wind_speed     = st.slider("Wind Speed (m/s)",  0.0, 15.0, 3.5, 0.5)
    wind_direction = st.slider("Wind Direction (°)", 0,  360,  180, 10)
    temperature    = st.slider("Temperature (°C)",  15,  45,   30,  1)
    humidity       = st.slider("Humidity (%)",      20,  100,  60,  5)

    st.markdown("### 🌿 Carbon Capture")
    num_capture_sites  = st.slider("Max Sites",        1, 20, 8)
    capture_efficiency = st.slider("Efficiency",     0.3, 0.95, 0.75, 0.05)
    budget_constraint  = st.slider("Budget (₹ Cr)", 10, 500, 150, 10)

    if st.button("🔄 Reset & Resimulate"):
        st.session_state.optimized = False
        st.session_state.capture_sites = []
        st.session_state.time_step += 1
        st.rerun()

# ── Compute ────────────────────────────────────────────────────────────────────
params = dict(
    industrial_factor=industrial_factor, traffic_factor=traffic_factor,
    population_million=population_million, green_cover=green_cover,
    wind_speed=wind_speed, wind_direction=wind_direction,
    temperature=temperature, humidity=humidity,
)
em  = st.session_state.emission_model
gs  = st.session_state.grid_sim
opt = st.session_state.optimizer

emission_grid    = gs.generate_emission_grid(params)
dispersion_grid  = gs.apply_dispersion(emission_grid, wind_speed, wind_direction)
total_emissions  = em.compute_total_emissions(params)
breakdown        = em.get_emission_breakdown(params)

if st.session_state.optimized and st.session_state.capture_sites:
    final_grid, captured = opt.apply_capture(
        dispersion_grid, st.session_state.capture_sites, capture_efficiency)
else:
    final_grid, captured = dispersion_grid, 0.0
net_emissions = total_emissions - captured

# ── KPIs ───────────────────────────────────────────────────────────────────────
c1,c2,c3,c4,c5 = st.columns(5)
kpi = "border-radius:10px;background:#1e2537;border:1px solid #2d3748;padding:16px;text-align:center;"
def kpi_card(col, val, label, color):
    col.markdown(f"<div style='{kpi}'><div style='font-size:1.7rem;font-weight:800;color:{color};'>{val}</div>"
                 f"<div style='color:#a0aec0;font-size:0.8rem;'>{label}</div></div>", unsafe_allow_html=True)

kpi_card(c1, f"{total_emissions:.1f}", "Total CO₂ (kt/yr)", "#f6ad55")
kpi_card(c2, f"{net_emissions:.1f}",   "Net Emissions (kt/yr)", "#fc8181")
kpi_card(c3, f"{captured:.1f}",        "Captured CO₂ (kt/yr)", "#68d391")
reduction = captured/total_emissions*100 if total_emissions>0 else 0
kpi_card(c4, f"{reduction:.1f}%",      "Reduction", "#76e4f7")
aqi = min(500, int(net_emissions*0.8+50))
aqi_c = "#68d391" if aqi<100 else "#f6ad55" if aqi<200 else "#fc8181"
kpi_card(c5, str(aqi),                 "AQI Equivalent", aqi_c)
st.markdown("<br>", unsafe_allow_html=True)

# ── Tabs ───────────────────────────────────────────────────────────────────────
tab1,tab2,tab3,tab4,tab5 = st.tabs([
    "🗺️ Heatmap","📊 Analysis","🌿 Capture Map","📈 Time Series","🎯 Optimization"
])

# ---- TAB 1: Heatmap ----------------------------------------------------------
with tab1:
    colL, colR = st.columns([3,1])
    with colL:
        st.markdown("### 2D Urban CO₂ Dispersion Heatmap")
        fig = go.Figure()
        fig.add_trace(go.Heatmap(
            z=final_grid,
            colorscale=[[0,"#0d1b2a"],[0.2,"#1a4a6b"],[0.4,"#2d8a4e"],
                        [0.6,"#f6ad55"],[0.8,"#e53e3e"],[1.0,"#742a2a"]],
            colorbar=dict(
    title=dict(
        text="CO₂ µg/m³",
        font=dict(color="white")
    ),
    tickfont=dict(color="white")
),
            hovertemplate="Grid(%{x},%{y})<br>CO₂: %{z:.1f} µg/m³<extra></extra>",
        ))
        if st.session_state.capture_sites:
            xs=[s[1] for s in st.session_state.capture_sites]
            ys=[s[0] for s in st.session_state.capture_sites]
            fig.add_trace(go.Scatter(x=xs,y=ys,mode="markers",
                marker=dict(symbol="star",size=14,color="#68d391",line=dict(width=2,color="white")),
                name="Capture Sites"))
        # Wind annotation
        ax=np.cos(np.radians(wind_direction))*3; ay=np.sin(np.radians(wind_direction))*3
        fig.add_annotation(x=15+ax,y=15+ay,ax=15,ay=15,xref="x",yref="y",axref="x",ayref="y",
            showarrow=True,arrowhead=3,arrowsize=2,arrowcolor="#76e4f7",arrowwidth=3)
        fig.add_annotation(x=15+ax,y=15+ay,text=f"Wind {wind_speed}m/s",
            font=dict(color="#76e4f7",size=11),showarrow=False,yshift=14,xref="x",yref="y")
        fig.update_layout(template="plotly_dark",paper_bgcolor="#0e1117",plot_bgcolor="#0e1117",
            height=520,margin=dict(l=20,r=20,t=30,b=20),
            xaxis_title="East-West (km)",yaxis_title="North-South (km)")
        st.plotly_chart(fig, use_container_width=True)

    with colR:
        st.markdown("### Zone Stats")
        zones = gs.get_zone_stats(final_grid)
        for z in zones:
            c = "#fc8181" if z["avg"]>200 else "#f6ad55" if z["avg"]>100 else "#68d391"
            st.markdown(f"""<div style='background:#1e2537;border-radius:8px;padding:10px;
                margin-bottom:8px;border-left:4px solid {c};'>
                <b style='color:{c};'>{z["name"]}</b><br>
                <span style='color:#e2e8f0;font-size:0.9rem;'>Avg: {z["avg"]:.1f} µg/m³</span><br>
                <span style='color:#a0aec0;font-size:0.8rem;'>Peak: {z["peak"]:.1f} µg/m³</span>
            </div>""", unsafe_allow_html=True)
        st.markdown("---")
        st.markdown(f"⭐ Capture Sites | ↗️ Wind | 30×30 grid | **{city}**")

# ---- TAB 2: Analysis ---------------------------------------------------------
with tab2:
    c1, c2 = st.columns(2)
    with c1:
        st.markdown("### Emission Source Breakdown")
        src = {k:v for k,v in breakdown.items() if v>0}
        colors = ["#667eea","#f093fb","#f5576c","#4fd1c5","#f6ad55","#68d391"]
        fig_pie = go.Figure(go.Pie(
            labels=list(src.keys()), values=list(src.values()), hole=0.5,
            marker=dict(colors=colors,line=dict(width=2,color="#0e1117")),
            textinfo="label+percent", textfont=dict(color="white",size=10),
        ))
        fig_pie.add_annotation(text=f"<b>{sum(src.values()):.0f}</b><br>kt/yr",
            x=0.5,y=0.5,font_size=16,font_color="white",showarrow=False)
        fig_pie.update_layout(template="plotly_dark",paper_bgcolor="#0e1117",
            height=380,margin=dict(l=10,r=10,t=30,b=10),legend=dict(font=dict(color="white")))
        st.plotly_chart(fig_pie, use_container_width=True)

    with c2:
        st.markdown("### Zone Emission Intensity")
        zone_names = list(gs.ZONE_DEFINITIONS.keys())
        zone_vals  = gs.get_zone_emissions(final_grid)
        bar_colors = ["#e53e3e" if v>200 else "#f6ad55" if v>100 else "#68d391" for v in zone_vals]
        fig_bar = go.Figure(go.Bar(
            x=zone_names, y=zone_vals, marker=dict(color=bar_colors),
            text=[f"{v:.0f}" for v in zone_vals], textposition="outside",
            textfont=dict(color="white"),
        ))
        fig_bar.add_hline(y=150,line_dash="dash",line_color="#76e4f7",
            annotation_text="Safe Limit",annotation_font_color="#76e4f7")
        fig_bar.update_layout(template="plotly_dark",paper_bgcolor="#0e1117",plot_bgcolor="#111827",
            height=380,margin=dict(l=10,r=10,t=30,b=10),
            yaxis_title="CO₂ Concentration (µg/m³)",xaxis=dict(tickangle=-20))
        st.plotly_chart(fig_bar, use_container_width=True)

    # Cross-section
    st.markdown("### Cross-Section Profile")
    mid = final_grid.shape[0] // 2
    fig_c = make_subplots(rows=1,cols=2,
        subplot_titles=["East-West Cross-Section","North-South Cross-Section"])
    fig_c.add_trace(go.Scatter(y=final_grid[mid,:],fill="tozeroy",
        fillcolor="rgba(102,126,234,0.2)",line=dict(color="#667eea",width=2),name="E-W"),row=1,col=1)
    fig_c.add_trace(go.Scatter(y=final_grid[:,mid],fill="tozeroy",
        fillcolor="rgba(240,147,251,0.2)",line=dict(color="#f093fb",width=2),name="N-S"),row=1,col=2)
    fig_c.update_layout(template="plotly_dark",paper_bgcolor="#0e1117",plot_bgcolor="#111827",
        height=280,margin=dict(l=10,r=10,t=40,b=10),showlegend=False,font=dict(color="white"))
    st.plotly_chart(fig_c, use_container_width=True)

# ---- TAB 3: Capture Map ------------------------------------------------------
with tab3:
    colA, colB = st.columns([2,1])
    hotspots = opt.identify_hotspots(dispersion_grid, num_capture_sites)
    recommended = opt.recommend_sites(dispersion_grid, hotspots, num_capture_sites)

    with colA:
        st.markdown("### Carbon Capture Site Recommendation Map")
        fig_cap = go.Figure()
        fig_cap.add_trace(go.Heatmap(z=dispersion_grid,colorscale="RdYlGn_r",opacity=0.8,
            colorbar=dict(
    title=dict(
        text="CO₂ µg/m³",
        font=dict(color="white")
    ),
    tickfont=dict(color="white")
),
            hovertemplate="Grid(%{x},%{y}): %{z:.1f} µg/m³<extra></extra>"))
        rx=[s[1] for s in recommended]; ry=[s[0] for s in recommended]
        fig_cap.add_trace(go.Scatter(x=rx,y=ry,mode="markers+text",
            marker=dict(symbol="star",size=18,color="#68d391",line=dict(width=2,color="white")),
            text=[f"R{i+1}" for i in range(len(recommended))],
            textposition="top center",textfont=dict(color="white",size=9),name="Recommended"))
        if st.session_state.capture_sites:
            ax2=[s[1] for s in st.session_state.capture_sites]
            ay2=[s[0] for s in st.session_state.capture_sites]
            fig_cap.add_trace(go.Scatter(x=ax2,y=ay2,mode="markers",
                marker=dict(symbol="circle",size=16,color="#f6ad55",line=dict(width=2,color="white")),
                name="Active Sites"))
        fig_cap.update_layout(template="plotly_dark",paper_bgcolor="#0e1117",plot_bgcolor="#0e1117",
            height=500,margin=dict(l=20,r=20,t=30,b=20),
            legend=dict(font=dict(color="white"),bgcolor="#1e2537"))
        st.plotly_chart(fig_cap, use_container_width=True)

    with colB:
        st.markdown("### 🎯 Recommended Sites")
        cap_per = total_emissions * capture_efficiency / max(len(recommended),1)
        for i,site in enumerate(recommended):
            intensity = dispersion_grid[site[0],site[1]]
            cost = opt.estimate_cost(intensity, budget_constraint)
            cap_i = cap_per * intensity/(dispersion_grid.max()+1e-6)
            color = "#68d391" if cost<budget_constraint*0.15 else "#f6ad55"
            st.markdown(f"""<div style='background:#1e2537;border-radius:8px;padding:10px;
                margin-bottom:8px;border-left:4px solid {color};'>
                <b style='color:{color};'>Site {i+1}</b> Grid({site[1]},{site[0]})<br>
                <span style='color:#e2e8f0;font-size:0.85rem;'>{intensity:.1f} µg/m³</span><br>
                <span style='color:#a0aec0;font-size:0.8rem;'>₹{cost:.1f} Cr | {cap_i:.1f} kt</span>
            </div>""", unsafe_allow_html=True)

        if st.button("✅ Deploy All Recommended Sites"):
            st.session_state.capture_sites = recommended
            st.session_state.optimized = True
            st.success(f"✅ Deployed {len(recommended)} sites!")
            st.rerun()

# ---- TAB 4: Time Series ------------------------------------------------------
with tab4:
    st.markdown("### Temporal CO₂ Emission Analysis")
    ts = em.generate_time_series(params, 365)
    dates = [datetime(2024,1,1)+timedelta(days=i) for i in range(365)]

    fig_ts = make_subplots(rows=2,cols=2,
        subplot_titles=["Daily Emissions","30-Day Rolling Average","Monthly Pattern","Temp vs Emission"])
    fig_ts.add_trace(go.Scatter(x=dates,y=ts["daily"],line=dict(color="#667eea",width=1),name="Daily"),row=1,col=1)
    fig_ts.add_trace(go.Scatter(x=dates[15:-14],y=ts["rolling30"],fill="tozeroy",
        fillcolor="rgba(102,126,234,0.15)",line=dict(color="#f093fb",width=2),name="30d MA"),row=1,col=2)
    months=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"]
    fig_ts.add_trace(go.Bar(x=months,y=ts["seasonal"],
        marker=dict(color=ts["seasonal"],colorscale="RdYlGn_r"),name="Monthly"),row=2,col=1)
    fig_ts.add_trace(go.Scatter(x=ts["temps"],y=ts["daily"],mode="markers",
        marker=dict(color="#f5576c",size=2,opacity=0.4),name="Scatter"),row=2,col=2)
    fig_ts.update_layout(template="plotly_dark",paper_bgcolor="#0e1117",plot_bgcolor="#111827",
        height=580,margin=dict(l=20,r=20,t=50,b=20),showlegend=False,font=dict(color="white"))
    st.plotly_chart(fig_ts, use_container_width=True)

    s1,s2,s3,s4 = st.columns(4)
    s1.metric("Peak Day (kt)", f"{max(ts['daily']):.1f}")
    s2.metric("Min Day (kt)",  f"{min(ts['daily']):.1f}")
    s3.metric("Annual Total (kt)", f"{sum(ts['daily']):.0f}")
    s4.metric("Seasonal σ",   f"{np.std(ts['seasonal']):.1f}")

# ---- TAB 5: Optimization -----------------------------------------------------
with tab5:
    st.markdown("### 🎯 Multi-Objective Carbon Capture Optimization Engine")
    st.info("Configure objectives and run the optimizer to find the globally optimal capture site placement.")

    c1,c2,c3 = st.columns(3)
    with c1:
        obj_e = st.checkbox("Minimize Net Emissions", True)
        obj_c = st.checkbox("Minimize Cost", True)
    with c2:
        obj_cov = st.checkbox("Maximize Spatial Coverage", True)
        obj_eq  = st.checkbox("Equity / Hotspot Reduction", False)
    with c3:
        algo   = st.selectbox("Algorithm", ["Greedy Heuristic","Genetic Algorithm","Simulated Annealing"])
        n_iter = st.slider("Iterations", 50, 500, 150, 50)

    st.markdown("<br>", unsafe_allow_html=True)
    col_btn = st.columns([1,2,1])
    with col_btn[1]:
        run_opt = st.button("🚀 RUN OPTIMIZATION ENGINE", use_container_width=True)

    if run_opt:
        objectives = (["emission"] if obj_e else []) + \
                     (["cost"]     if obj_c else []) + \
                     (["coverage"] if obj_cov else []) + \
                     (["equity"]   if obj_eq else [])
        if not objectives:
            st.error("Select at least one objective.")
        else:
            prog = st.progress(0)
            stat = st.empty()
            scores = []; best_score=1e9; best_sites=[]

            for i in range(n_iter):
                prog.progress((i+1)/n_iter)
                if i%25==0:
                    stat.markdown(f"**🔄 Iteration {i}/{n_iter}**")
                sites, score = opt.optimize_step(
                    dispersion_grid, num_capture_sites, budget_constraint,
                    capture_efficiency, objectives, algo)
                scores.append(score)
                if score < best_score:
                    best_score=score; best_sites=sites[:]

            prog.progress(1.0)
            stat.markdown("**✅ Optimization complete!**")
            st.session_state.capture_sites = best_sites
            st.session_state.optimized = True

            # Convergence plot
            running_best = [min(scores[:i+1]) for i in range(len(scores))]
            fig_conv = go.Figure()
            fig_conv.add_trace(go.Scatter(y=scores,line=dict(color="#667eea",width=1),
                fill="tozeroy",fillcolor="rgba(102,126,234,0.1)",name="Score"))
            fig_conv.add_trace(go.Scatter(y=running_best,line=dict(color="#68d391",width=2,dash="dash"),
                name="Best"))
            fig_conv.update_layout(template="plotly_dark",paper_bgcolor="#0e1117",plot_bgcolor="#111827",
                height=300,title="Convergence Curve",xaxis_title="Iteration",yaxis_title="Score",
                margin=dict(l=20,r=20,t=40,b=20),legend=dict(font=dict(color="white")))
            st.plotly_chart(fig_conv, use_container_width=True)

            _, final_cap = opt.apply_capture(dispersion_grid, best_sites, capture_efficiency)
            total_cost = sum(opt.estimate_cost(dispersion_grid[r,c], budget_constraint) for r,c in best_sites)
            roi = (final_cap*1200)/(total_cost*1e7) if total_cost>0 else 0

            r1,r2,r3,r4 = st.columns(4)
            r1.metric("Optimal Sites",    len(best_sites))
            r2.metric("CO₂ Captured",     f"{final_cap:.1f} kt/yr")
            r3.metric("Total Cost",        f"₹{total_cost:.0f} Cr")
            r4.metric("ROI (₹/tonne)",     f"₹{roi:.0f}")

            st.success(f"🌿 {len(best_sites)} sites deployed — capturing {final_cap:.1f} kt CO₂/yr "
                       f"at ₹{total_cost:.0f} Cr investment.")
            st.rerun()

# ── Footer ─────────────────────────────────────────────────────────────────────
st.markdown("---")
st.markdown("""<div style='text-align:center;color:#4a5568;font-size:0.8rem;padding:10px 0;'>
🌍 Digital Twin CO₂ Platform &nbsp;|&nbsp; National Hackathon Edition &nbsp;|&nbsp;
Gaussian Dispersion Model + Multi-Objective Optimization &nbsp;|&nbsp; Built with Streamlit & Plotly
</div>""", unsafe_allow_html=True)