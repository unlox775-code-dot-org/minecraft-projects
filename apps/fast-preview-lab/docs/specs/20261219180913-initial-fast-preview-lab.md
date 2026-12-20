Spec Status: unresolved
Spec Type: initial-product-spec
Created: 2026-12-20T02:09:13Z
Product: apps/fast-preview-lab

# Initial stub: fast-preview-lab

## Goal

Invent, inspect, preview, and sweep seeds. 3D drawing lives in this app.

## Boundary

This product lives at `apps/fast-preview-lab`. Owns screens and the AI-assisted idea loop. Durable experiments live in experiment-store.

## Expected interfaces

- Screens: Vanilla Biomes, New Idea, Preview, Seed Sweep, Experiments, Setup / diagnostics.
- Calls worldgen-files, chunk-sampler, and experiment-store.
- Hands an experiment id to minecraft-lab. Does not open the Minecraft client.

## Isolation Demo

Apps do not get an Isolation Demo. Package demos remain the way to operate generation and files alone.

## TODO for Phase 03

Expand this stub into a complete product spec: goals, boundaries, interface inventory, screens, Isolation Demo details, customer assumptions, validation plan, and first implementation checklist. Leave `Spec Status: unresolved`.
