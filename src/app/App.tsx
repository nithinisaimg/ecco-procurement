import React from 'react';
import { RouterProvider } from 'react-router-dom';
import { router } from './router';
import { CurrencyProvider } from '../context/CurrencyContext';
import { DatasetProvider } from '../context/DatasetContext';

export const App: React.FC = () => {
  return (
    <CurrencyProvider>
      <DatasetProvider>
        <RouterProvider router={router} />
      </DatasetProvider>
    </CurrencyProvider>
  );
};

export default App;
