import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import App from './App';

beforeEach(() => {
  sessionStorage.clear();
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => [] });
});

test('renders the login screen when no user is authenticated', () => {
  render(<App />);
  expect(screen.getAllByText(/Connexion/i).length).toBeGreaterThan(0);
  expect(screen.getByText('Biométrie')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Mot de passe'));
  expect(screen.getByPlaceholderText('Mot de passe')).toBeInTheDocument();
});
