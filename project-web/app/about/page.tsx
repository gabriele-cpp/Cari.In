import type { Metadata } from 'next';
import Icon from '@/components/Icon';
import { APP_NAME } from '@/lib/config';

export const metadata: Metadata = {
  title: 'About',
  description: `Learn how ${APP_NAME} helps you discover skincare through customer reviews.`,
};

const STEPS = [
  { icon: 'keyboard', title: 'Describe what you need', text: 'Search in everyday language, just as you would ask a friend.' },
  { icon: 'layers', title: 'Explore matching products', text: 'We look for products that fit the needs behind your search.' },
  { icon: 'columns', title: 'Read real customer feedback', text: 'Browse product details and reviews to make a more informed choice.' },
  { icon: 'list', title: 'Ask a specific question', text: 'Get an answer based on the available reviews for that product.' },
];

const TEAM = [
  { initials: 'GE', name: 'Gabriel Emil' },
  { initials: 'DL', name: 'Daniel G.O. Latupeirissa' },
  { initials: 'KL', name: 'Kenny Lay' },
];

export default function AboutPage() {
  return (
    <main id="main" className="container">
      <section className="about-hero" aria-labelledby="about-title">
        <p className="eyebrow">About the project</p>
        <h1 className="page-title" id="about-title">Skincare discovery, <em>made more personal.</em></h1>
        <p className="section-lead">
          {APP_NAME} helps you explore skincare products using everyday language and customer feedback.
          It is a student project from the Informatics program at Universitas Pelita Harapan.
        </p>
      </section>

      <section className="section" id="how-it-works" aria-labelledby="how-title">
        <p className="eyebrow">How it works</p>
        <h2 className="section-title" id="how-title">A simpler way to find your next product</h2>
        <ol className="steps" aria-label="How to use Cari.in">
          {STEPS.map((step) => (
            <li className="step" key={step.icon}>
              <span className="step__icon"><Icon name={step.icon} size={20} /></span>
              <h3 className="step__title">{step.title}</h3>
              <p className="step__text">{step.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="section" aria-labelledby="features-title">
        <p className="eyebrow">What you can do</p>
        <h2 className="section-title" id="features-title">Find products and learn from reviews</h2>
        <div className="grid-2 section-body">
          <article className="card feature-card">
            <p className="field-label">Product discovery</p>
            <h3>Search by what your skin needs</h3>
            <p>Describe the feel, concern, or product you are looking for. Browse matching items and compare their details.</p>
          </article>
          <article className="card feature-card">
            <p className="field-label">Customer reviews</p>
            <h3>Ask about a product</h3>
            <p>Ask a question in English and see an answer supported by relevant customer review excerpts when available.</p>
          </article>
        </div>
        <p className="section-lead">Product information and customer reviews are for general discovery only. They are not medical advice.</p>
      </section>

      <section className="section" aria-labelledby="team-title">
        <p className="eyebrow">The team</p>
        <h2 className="section-title" id="team-title">Built by students at UPH</h2>
        <p className="section-lead">Informatics Program, Universitas Pelita Harapan.</p>
        <div className="grid-3 section-body">
          {TEAM.map((member) => (
            <article className="card team-card" key={member.initials}>
              <span className="avatar" aria-hidden="true">{member.initials}</span>
              <div><h3>{member.name}</h3><p>Informatics, UPH</p></div>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}
