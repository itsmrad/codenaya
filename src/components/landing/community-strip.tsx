"use client";

import { Component, type ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "convex/react";
import { ArrowRight } from "lucide-react";

import { api } from "../../../convex/_generated/api";

import "./closing.css";

/** One large picture and two beside it: the strip is always this many, so no row is ever short (#253). */
const SHOWN = 3;

/**
 * Hides its children if they throw. The strip is optional, so a failing query
 * (e.g. the frontend deployed before the Convex functions it reads) must not
 * take the landing page down with it.
 */
export class HideOnError extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export const LandingCommunityStrip = () => (
  <HideOnError>
    <CommunityStrip />
  </HideOnError>
);

/** Projects people really shared, each with its own screenshot. Nothing until there are three. */
export const CommunityStrip = () => {
  const featured = useQuery(api.showcase.getFeatured, { limit: 2 * SHOWN });
  const projects = featured?.filter((project) => project.previewUrl).slice(0, SHOWN) ?? [];
  if (projects.length < SHOWN) return null;

  return (
    <section className="built" aria-labelledby="built-title">
      <div className="built-head">
        <h2 id="built-title" className="section-title">
          Built with Codenaya
        </h2>
        <Link href="/showcase">All projects</Link>
      </div>
      <ul>
        {projects.map((project) => (
          <li key={project._id}>
            <Link href={`/showcase/${project._id}`}>
              <img src={project.previewUrl!} alt="" loading="lazy" decoding="async" />
              <p className="built-name">
                <b>{project.title}</b>
                <ArrowRight aria-hidden />
              </p>
              <p>by {project.ownerName}</p>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
};
