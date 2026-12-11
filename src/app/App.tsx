import React from 'react';
import { RouterProvider } from 'react-router-dom';
import { router } from './router';
import { CurrencyProvider } from '../context/CurrencyContext';

export const App: React.FC = () => {
  return (
    <CurrencyProvider>
      <RouterProvider router={router} />
    </CurrencyProvider>
  );
};

export default App;
