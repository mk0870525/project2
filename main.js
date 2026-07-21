const menuToggle = document.querySelector('.menu-toggle');
const topbar = document.querySelector('.topbar');

if (menuToggle && topbar) {
    menuToggle.addEventListener('click', () => {
        topbar.classList.toggle('open');
    });
}

const filterButtons = document.querySelectorAll('.filter-pill');
const destinationCards = document.querySelectorAll('.destination-card');

filterButtons.forEach((button) => {
    button.addEventListener('click', () => {
        const selectedFilter = button.getAttribute('data-filter') || 'all';

        filterButtons.forEach((btn) => btn.classList.remove('active'));
        button.classList.add('active');

        destinationCards.forEach((card) => {
            const category = card.getAttribute('data-category') || 'all';
            const shouldShow = selectedFilter === 'all' || category === selectedFilter;
            card.classList.toggle('is-hidden', !shouldShow);
        });
    });
});

const signupForm = document.getElementById('signupForm');
const loginForm = document.getElementById('loginForm');
const contactForms = document.querySelectorAll('form.contact-form');

if (signupForm) {
    signupForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const formData = new FormData(signupForm);
        const data = Object.fromEntries(formData.entries());
        const message = document.getElementById('signupMessage');

        if (data.password !== data.confirmPassword) {
            message.textContent = 'Passwords do not match';
            return;
        }

        const response = await fetch('/api/signup', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: data.name, email: data.email, password: data.password })
        });

        const result = await response.json();
        message.textContent = result.message;
    });
}

if (loginForm) {
    loginForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const formData = new FormData(loginForm);
        const data = Object.fromEntries(formData.entries());
        const message = document.getElementById('loginMessage');

        const response = await fetch('/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: data.email, password: data.password })
        });

        const result = await response.json();
        message.textContent = result.message;
    });
}

contactForms.forEach((form) => {
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const formData = new FormData(form);
        const data = Object.fromEntries(formData.entries());
        const messageId = form.id === 'homeContactForm' ? 'homeContactMessage' : 'contactMessage';
        const message = document.getElementById(messageId);

        const response = await fetch('/api/contact', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: data.name, email: data.email, message: data.message })
        });

        const result = await response.json();
        if (message) {
            message.textContent = result.message;
        }
    });
});
