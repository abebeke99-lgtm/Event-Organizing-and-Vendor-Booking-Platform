import React from 'react';
import Navbar from './Navbar.jsx';
import TopBar from './TopBar.jsx';
import './Header.css';

export default function Header({ children, ...props }) {
  return (
    <div className="eventhub-header">
      {children || (
        <>
          <TopBar language={props.language} onLanguageChange={props.onLanguageChange} />
          <Navbar {...props} />
        </>
      )}
    </div>
  );
}
