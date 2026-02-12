import { useState, useEffect } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import '../css/common.css';
import Header from './components/Header';
import apiFetch from '@wordpress/api-fetch';
import ListView from './components/ListView';
import MultiSelect from './components/MultiSelect';

const STOCK_STATUSES = [
	{ value: 'instock', label: 'In stock' },
	{ value: 'outofstock', label: 'Out of stock' },
	{ value: 'onbackorder', label: 'On backorder' },
];

/**
 * WeDocs hierarchy: Documentation (root) → Section → Article.
 * @see https://wedocs.co/docs/wedocs/how-to/how-to-create-a-section/
 */
const WEDOCS_HIERARCHY_OPTIONS = [
	{ value: 1, label: __('Documentation only', 'content-forge'), levelsLabel: __('1 level', 'content-forge'), description: __('Only top-level documentation items (flat list).', 'content-forge') },
	{ value: 2, label: __('Documentation + Sections', 'content-forge'), levelsLabel: __('2 levels', 'content-forge'), description: __('One documentation root with sections under it.', 'content-forge') },
	{ value: 3, label: __('Documentation + Sections + Articles', 'content-forge'), levelsLabel: __('3 levels', 'content-forge'), description: __('Doc → Sections → Articles (full weDocs structure).', 'content-forge') },
	{ value: 4, label: __('Full hierarchy (4 levels)', 'content-forge'), levelsLabel: __('4 levels', 'content-forge'), description: __('Doc → Sections → Articles → nested Articles.', 'content-forge') },
	{ value: 5, label: __('Full hierarchy (5 levels)', 'content-forge'), levelsLabel: __('5 levels', 'content-forge'), description: __('Doc → Sections → Articles with deeper nesting.', 'content-forge') },
];

function getDocsLevelCounts(total, levels) {
	if (levels < 2 || total < 2) {
		return [Math.min(1, total)];
	}
	let remaining = total - 1;
	const result = [1];
	for (let l = 1; l < levels; l++) {
		const levelsLeft = levels - l;
		const take = Math.ceil(remaining / levelsLeft);
		result.push(take);
		remaining -= take;
	}
	return result;
}

/**
 * Random split of total into levels parts, each >= 1 (for WeDocs hierarchy).
 * Requires total >= levels.
 */
function randomLevelCounts(total, levels) {
	if (levels < 2 || total < levels) {
		return total >= 1 ? [total] : [1];
	}
	let remaining = total - levels;
	const counts = [];
	for (let l = 0; l < levels - 1; l++) {
		const take = Math.floor(Math.random() * (remaining + 1));
		counts.push(1 + take);
		remaining -= take;
	}
	counts.push(1 + remaining);
	return counts;
}

function getWedocsLevelName(levelIndex) {
	const names = ['Documentation', 'Sections', 'Articles'];
	return names[Math.min(levelIndex, 2)] || 'Articles';
}

function AddNewView({ onCancel, onSuccess }) {
	const postTypes = window.cforge?.post_types || [];
	const woocommerceActive = window.cforge?.woocommerce_active || false;
	const wedocsActive = window.cforge?.wedocs_active || false;

	const [form, setForm] = useState({
		post_type: postTypes.length ? postTypes[0].name : '',
		post_number: 1,
		post_status: 'publish',
		product_options: {
			price_min: 0,
			price_max: 99.99,
			sale_price_min: '',
			sale_price_max: '',
			generate_sku: true,
			sku_prefix: 'CF-',
			stock_status: ['instock'],
		},
		docs_options: {
			levels: 1,
			level_counts: null,
		},
	});
	const [errors, setErrors] = useState({});
	const [notice, setNotice] = useState(null);
	const [submitting, setSubmitting] = useState(false);

	useEffect(() => {
		if (postTypes.length && !form.post_type) {
			setForm((f) => ({ ...f, post_type: postTypes[0].name }));
		}
	}, [postTypes, form.post_type]);

	const levels = form.docs_options.levels;
	const totalForDocs = Math.max(1, Number(form.post_number) || 1);
	const levelCounts = form.docs_options.level_counts;
	const levelsNeedCounts = form.post_type === 'docs' && wedocsActive && levels >= 2 && totalForDocs >= levels;

	useEffect(() => {
		if (!levelsNeedCounts) return;
		setForm((f) => ({
			...f,
			docs_options: {
				...f.docs_options,
				level_counts: randomLevelCounts(totalForDocs, levels),
			},
		}));
	}, [levelsNeedCounts, levels, totalForDocs]);

	const validate = () => {
		const newErrors = {};
		const num = Number(form.post_number);
		if (!num || num < 1) {
			newErrors.post_number = __('Number must be at least 1', 'content-forge');
		}
		if (!form.post_type) {
			newErrors.post_type = __('Please select a post type', 'content-forge');
		}
		if (form.post_type === 'product' && woocommerceActive) {
			const po = form.product_options;
			const priceMin = Number(po.price_min);
			const priceMax = Number(po.price_max);
			if (isNaN(priceMin) || priceMin < 0) {
				newErrors.price_min = __('Invalid minimum price', 'content-forge');
			}
			if (isNaN(priceMax) || priceMax < priceMin) {
				newErrors.price_max = __('Invalid maximum price', 'content-forge');
			}
			const statuses = Array.isArray(po.stock_status) ? po.stock_status : [po.stock_status];
			if (statuses.length === 0) {
				newErrors.stock_status = __('Select at least one stock status', 'content-forge');
			}
		}
		if (form.post_type === 'docs' && wedocsActive && form.docs_options.levels >= 2 && Array.isArray(form.docs_options.level_counts)) {
			const counts = form.docs_options.level_counts;
			const sum = counts.reduce((s, c) => s + (Number(c) || 0), 0);
			if (sum !== num) {
				newErrors.docs_level_counts = __('Level counts must total the number to generate.', 'content-forge');
			} else if (counts.some((c) => (Number(c) || 0) < 1)) {
				newErrors.docs_level_counts = __('Each level must have at least 1 item.', 'content-forge');
			}
		}
		return newErrors;
	};

	const handleSubmit = async (e) => {
		e.preventDefault();
		const validationErrors = validate();
		setErrors(validationErrors);
		if (Object.keys(validationErrors).length > 0) return;

		setSubmitting(true);
		setNotice(null);
		const payload = {
			post_type: form.post_type,
			post_number: Number(form.post_number),
			post_status: form.post_status,
			comment_status: 'closed',
		};
		if (form.post_type === 'product' && woocommerceActive) {
			const po = form.product_options;
			payload.product_options = {
				price_min: Number(po.price_min),
				price_max: Number(po.price_max),
				stock_status: Array.isArray(po.stock_status) ? po.stock_status : [po.stock_status],
				generate_sku: Boolean(po.generate_sku),
				sku_prefix: po.sku_prefix || 'CF-',
			};
			if (po.sale_price_min !== '' && po.sale_price_max !== '') {
				payload.product_options.sale_price_min = Number(po.sale_price_min);
				payload.product_options.sale_price_max = Number(po.sale_price_max);
			}
		}
		if (form.post_type === 'docs' && wedocsActive) {
			const levels = Number(form.docs_options.levels) || 1;
			payload.docs_options = { levels: Math.min(5, Math.max(1, levels)) };
			if (levels >= 2 && Array.isArray(form.docs_options.level_counts) && form.docs_options.level_counts.length === levels) {
				payload.docs_options.level_counts = form.docs_options.level_counts.map((c) => Math.max(1, parseInt(c, 10) || 1));
				payload.post_number = payload.docs_options.level_counts.reduce((s, c) => s + c, 0);
			}
		}
		try {
			await apiFetch({
				path: 'posts/bulk',
				method: 'POST',
				data: payload,
			});
			setNotice({
				message: __('Content generated successfully!', 'content-forge'),
				status: 'success',
			});
			setTimeout(() => {
				setNotice(null);
				onSuccess();
			}, 1500);
		} catch (err) {
			setNotice({
				message: err?.message || __('An error occurred. Please try again.', 'content-forge'),
				status: 'error',
			});
		} finally {
			setSubmitting(false);
		}
	};

	const errorClass = (field) => (errors[field] ? 'cforge-border-red-500 cforge-outline-red-500' : '');
	const isProduct = form.post_type === 'product' && woocommerceActive;

	return (
		<div className="cforge-w-full cforge-bg-white cforge-rounded cforge-p-6 cforge-relative cforge-max-w-2xl">
			{notice && (
				<div
					className={`cforge-mb-4 cforge-p-3 cforge-rounded cforge-text-white ${
						notice.status === 'success' ? 'cforge-bg-success' : 'cforge-bg-error'
					}`}
				>
					{notice.message}
				</div>
			)}
			<form onSubmit={handleSubmit}>
				<div className="cforge-mt-6 cforge-space-y-4">
					<div>
						<label className="cforge-block cforge-mb-1 cforge-font-medium">
							{__('Post type', 'content-forge')}
						</label>
						<select
							className={`cforge-input cforge-w-full ${errorClass('post_type')}`}
							value={form.post_type}
							onChange={(e) => setForm({ ...form, post_type: e.target.value })}
						>
							{postTypes.map((pt) => (
								<option key={pt.name} value={pt.name}>
									{pt.label}
								</option>
							))}
						</select>
						{errors.post_type && (
							<p className="cforge-text-red-500 cforge-text-sm cforge-mt-1">{errors.post_type}</p>
						)}
					</div>
					<div>
						<label className="cforge-block cforge-mb-1 cforge-font-medium">
							{__('Number to generate', 'content-forge')}
						</label>
						<input
							type="number"
							min="1"
							className={`cforge-input ${errorClass('post_number')}`}
							value={form.post_number}
							onChange={(e) => setForm({ ...form, post_number: e.target.value })}
						/>
						{errors.post_number && (
							<p className="cforge-text-red-500 cforge-text-sm cforge-mt-1">{errors.post_number}</p>
						)}
					</div>
					<div>
						<label className="cforge-block cforge-mb-1 cforge-font-medium">
							{__('Status', 'content-forge')}
						</label>
						<select
							className="cforge-input cforge-w-full"
							value={form.post_status}
							onChange={(e) => setForm({ ...form, post_status: e.target.value })}
						>
							<option value="publish">{__('Published', 'content-forge')}</option>
							<option value="draft">{__('Draft', 'content-forge')}</option>
							<option value="pending">{__('Pending', 'content-forge')}</option>
						</select>
					</div>

					{form.post_type === 'docs' && wedocsActive && (
						<div className="cforge-border cforge-border-border cforge-rounded cforge-p-4 cforge-bg-tertiary/30 cforge-space-y-4">
							<h3 className="cforge-text-lg cforge-font-semibold cforge-m-0">
								{__('WeDocs hierarchy', 'content-forge')}
							</h3>
							<p className="cforge-text-sm cforge-text-secondary cforge-m-0">
								{__('In weDocs, content is organized as: Documentation (root) → Sections → Articles. Choose what to generate below.', 'content-forge')}
								{' '}
								<a
									href="https://wedocs.co/docs/wedocs/how-to/how-to-create-a-section/"
									target="_blank"
									rel="noopener noreferrer"
									className="cforge-text-primary cforge-underline hover:cforge-no-underline"
								>
									{__('Learn more', 'content-forge')}
								</a>
							</p>
							<div>
								<label className="cforge-block cforge-mb-1 cforge-font-medium">
									{__('What to generate', 'content-forge')}
								</label>
								<select
									className="cforge-input cforge-w-full"
									value={form.docs_options.levels}
									onChange={(e) =>
										setForm({
											...form,
											docs_options: {
												...form.docs_options,
												levels: Number(e.target.value),
											},
										})
									}
								>
									{WEDOCS_HIERARCHY_OPTIONS.map((opt) => (
										<option key={opt.value} value={opt.value}>
											{opt.label} ({opt.levelsLabel})
										</option>
									))}
								</select>
								{(() => {
									const selected = WEDOCS_HIERARCHY_OPTIONS.find((o) => o.value === form.docs_options.levels);
									if (!selected) return null;
									return (
										<p className="cforge-text-sm cforge-text-secondary cforge-mt-1 cforge-mb-0">
											{selected.description}
										</p>
									);
								})()}
							</div>
							{levelsNeedCounts && Array.isArray(levelCounts) && levelCounts.length === levels && (
								<>
									<p className="cforge-text-sm cforge-text-secondary cforge-m-0">
										{__('Edit the number for each level (last level auto-adjusts so total matches).', 'content-forge')}
									</p>
									<div className="cforge-space-y-3">
										{levelCounts.map((count, idx) => {
											const isLast = idx === levels - 1;
											const levelName = getWedocsLevelName(idx);
											return (
												<div key={idx} className="cforge-flex cforge-items-center cforge-gap-2">
													<label className="cforge-w-32 cforge-text-sm cforge-font-medium">
														{__(levelName, 'content-forge')}:
													</label>
													<input
														type="number"
														min={isLast ? 0 : 1}
														className="cforge-input cforge-w-24"
														value={isLast ? Math.max(0, Number(count)) : count}
														readOnly={isLast}
														title={isLast ? __('Auto-calculated so total matches.', 'content-forge') : undefined}
														onChange={(e) => {
															if (isLast) return;
															const val = parseInt(e.target.value, 10);
															if (Number.isNaN(val)) return;
															const next = [...levelCounts];
															next[idx] = Math.max(1, val);
															const sumOthers = next.slice(0, -1).reduce((s, c) => s + Number(c), 0);
															next[levels - 1] = totalForDocs - sumOthers;
															setForm({
																...form,
																docs_options: { ...form.docs_options, level_counts: next },
															});
														}}
													/>
													{isLast && (
														<span className="cforge-text-xs cforge-text-secondary">
															{__('(auto)', 'content-forge')}
														</span>
													)}
												</div>
											);
										})}
									</div>
									<p className="cforge-text-sm cforge-font-medium cforge-text-primary cforge-m-0">
										{__('Total:', 'content-forge')} {levelCounts.reduce((s, c) => s + (Number(c) || 0), 0)}
									</p>
									{errors.docs_level_counts && (
										<p className="cforge-text-sm cforge-text-red-500 cforge-m-0">{errors.docs_level_counts}</p>
									)}
								</>
							)}
						</div>
					)}

					{isProduct && (
						<div className="cforge-border cforge-border-border cforge-rounded cforge-p-4 cforge-bg-tertiary/30 cforge-space-y-4">
							<h3 className="cforge-text-lg cforge-font-semibold cforge-m-0">
								{__('WooCommerce product settings', 'content-forge')}
							</h3>
							<div className="cforge-grid cforge-grid-cols-2 cforge-gap-4">
								<div>
									<label className="cforge-block cforge-mb-1 cforge-font-medium">
										{__('Price min', 'content-forge')}
									</label>
									<input
										type="number"
										step="0.01"
										min="0"
										className={`cforge-input cforge-w-full ${errorClass('price_min')}`}
										value={form.product_options.price_min}
										onChange={(e) =>
											setForm({
												...form,
												product_options: {
													...form.product_options,
													price_min: e.target.value,
												},
											})
										}
									/>
									{errors.price_min && (
										<p className="cforge-text-red-500 cforge-text-sm cforge-mt-1">{errors.price_min}</p>
									)}
								</div>
								<div>
									<label className="cforge-block cforge-mb-1 cforge-font-medium">
										{__('Price max', 'content-forge')}
									</label>
									<input
										type="number"
										step="0.01"
										min="0"
										className={`cforge-input cforge-w-full ${errorClass('price_max')}`}
										value={form.product_options.price_max}
										onChange={(e) =>
											setForm({
												...form,
												product_options: {
													...form.product_options,
													price_max: e.target.value,
												},
											})
										}
									/>
									{errors.price_max && (
										<p className="cforge-text-red-500 cforge-text-sm cforge-mt-1">{errors.price_max}</p>
									)}
								</div>
							</div>
							<div className="cforge-grid cforge-grid-cols-2 cforge-gap-4">
								<div>
									<label className="cforge-block cforge-mb-1 cforge-font-medium">
										{__('Sale price min (optional)', 'content-forge')}
									</label>
									<input
										type="number"
										step="0.01"
										min="0"
										placeholder={__('Leave empty to skip', 'content-forge')}
										className="cforge-input cforge-w-full"
										value={form.product_options.sale_price_min}
										onChange={(e) =>
											setForm({
												...form,
												product_options: {
													...form.product_options,
													sale_price_min: e.target.value,
												},
											})
										}
									/>
								</div>
								<div>
									<label className="cforge-block cforge-mb-1 cforge-font-medium">
										{__('Sale price max (optional)', 'content-forge')}
									</label>
									<input
										type="number"
										step="0.01"
										min="0"
										placeholder={__('Leave empty to skip', 'content-forge')}
										className="cforge-input cforge-w-full"
										value={form.product_options.sale_price_max}
										onChange={(e) =>
											setForm({
												...form,
												product_options: {
													...form.product_options,
													sale_price_max: e.target.value,
												},
											})
										}
									/>
								</div>
							</div>
							<div className="cforge-flex cforge-items-center cforge-gap-2">
								<input
									type="checkbox"
									id="cforge-generate-sku"
									checked={form.product_options.generate_sku}
									onChange={(e) =>
										setForm({
											...form,
											product_options: {
												...form.product_options,
												generate_sku: e.target.checked,
											},
										})
									}
								/>
								<label htmlFor="cforge-generate-sku" className="cforge-font-medium">
									{__('Generate SKU', 'content-forge')}
								</label>
							</div>
							{form.product_options.generate_sku && (
								<div>
									<label className="cforge-block cforge-mb-1 cforge-font-medium">
										{__('SKU prefix', 'content-forge')}
									</label>
									<input
										type="text"
										className="cforge-input cforge-w-full cforge-max-w-xs"
										value={form.product_options.sku_prefix}
										onChange={(e) =>
											setForm({
												...form,
												product_options: {
													...form.product_options,
													sku_prefix: e.target.value,
												},
											})
										}
									/>
								</div>
							)}
							<div>
								<MultiSelect
									options={STOCK_STATUSES}
									value={Array.isArray(form.product_options.stock_status) ? form.product_options.stock_status : [form.product_options.stock_status]}
									onChange={(selected) =>
										setForm({
											...form,
											product_options: {
												...form.product_options,
												stock_status: selected.length ? selected : ['instock'],
											},
										})
									}
									label={__('Stock status', 'content-forge')}
									placeholder={__('Select one or more...', 'content-forge')}
								/>
								{errors.stock_status && (
									<p className="cforge-text-red-500 cforge-text-sm cforge-mt-1">{errors.stock_status}</p>
								)}
							</div>
						</div>
					)}
				</div>
				<div className="cforge-flex cforge-justify-end cforge-mt-6 cforge-gap-2">
					<button
						type="button"
						className="cforge-bg-gray-200 cforge-text-gray-700 cforge-px-4 cforge-py-2 cforge-rounded cforge-font-semibold hover:cforge-bg-gray-300"
						onClick={onCancel}
						disabled={submitting}
					>
						{__('Cancel', 'content-forge')}
					</button>
					<button
						type="submit"
						className="cforge-bg-primary cforge-text-white cforge-px-4 cforge-py-2 cforge-rounded cforge-font-semibold hover:cforge-bg-primaryHover"
						disabled={submitting}
					>
						{submitting ? __('Generating...', 'content-forge') : __('Generate', 'content-forge')}
					</button>
				</div>
			</form>
		</div>
	);
}

function CptApp() {
	const [view, setView] = useState('list');
	const [items, setItems] = useState([]);
	const [total, setTotal] = useState(0);
	const [page, setPage] = useState(1);
	const [perPage] = useState(15);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState(null);
	const [deleting, setDeleting] = useState(null);
	const [notice, setNotice] = useState(null);
	const totalPages = Math.ceil(total / perPage);

	useEffect(() => {
		if (window.cforge?.rest_nonce) {
			apiFetch.use(apiFetch.createNonceMiddleware(window.cforge.rest_nonce));
		}
		if (window.cforge?.apiUrl) {
			apiFetch.use(apiFetch.createRootURLMiddleware(window.cforge.apiUrl));
		}
	}, []);

	useEffect(() => {
		if (view !== 'list') return;

		let isMounted = true;
		setLoading(true);
		setError(null);

		apiFetch({
			path: `posts/list?page=${page}&per_page=${perPage}&exclude_post_types=post,page`,
			method: 'GET',
		})
			.then((res) => {
				if (!isMounted) return;
				setItems(res.items || []);
				setTotal(res.total || 0);
				setLoading(false);
			})
			.catch((err) => {
				if (!isMounted) return;
				setError(err.message || __('Failed to load data', 'content-forge'));
				setLoading(false);
			});
		return () => {
			isMounted = false;
		};
	}, [page, perPage, view]);

	const handlePageChange = (newPage) => {
		setPage(newPage);
	};

	const refreshList = (targetPage = null) => {
		const pageToLoad = targetPage !== null ? targetPage : page;
		setLoading(true);
		setError(null);

		apiFetch({
			path: `posts/list?page=${pageToLoad}&per_page=${perPage}&exclude_post_types=post,page`,
			method: 'GET',
		})
			.then((res) => {
				setItems(res.items || []);
				setTotal(res.total || 0);
				if (targetPage !== null) {
					setPage(pageToLoad);
				}
				setLoading(false);
			})
			.catch((err) => {
				setError(err.message || __('Failed to load data', 'content-forge'));
				setLoading(false);
			});
	};

	const handleDelete = async (itemId) => {
		if (!window.confirm(__('Are you sure you want to delete this item?', 'content-forge'))) {
			return;
		}

		setDeleting(itemId);
		setNotice(null);
		try {
			await apiFetch({
				path: `posts/${itemId}`,
				method: 'DELETE',
			});
			setNotice({
				message: __('Item deleted successfully!', 'content-forge'),
				status: 'success',
			});
			const currentPageItemCount = items.length;
			if (currentPageItemCount === 1 && page > 1) {
				refreshList(page - 1);
			} else {
				refreshList();
			}
			setDeleting(null);
			setTimeout(() => setNotice(null), 3000);
		} catch (err) {
			setNotice({
				message: err.message || __('Failed to delete item', 'content-forge'),
				status: 'error',
			});
			setDeleting(null);
			setTimeout(() => setNotice(null), 5000);
		}
	};

	const handleDeleteAll = async () => {
		if (!window.confirm(__('Are you sure you want to delete all generated items?', 'content-forge'))) {
			return;
		}

		setDeleting('all');
		setNotice(null);
		try {
			await apiFetch({
				path: 'posts/bulk',
				method: 'DELETE',
			});
			setNotice({
				message: __('All items deleted successfully!', 'content-forge'),
				status: 'success',
			});
			setItems([]);
			setTotal(0);
			setDeleting(null);
			setTimeout(() => setNotice(null), 3000);
		} catch (err) {
			setNotice({
				message: err.message || __('Failed to delete items', 'content-forge'),
				status: 'error',
			});
			setDeleting(null);
			setTimeout(() => setNotice(null), 5000);
		}
	};

	const handleSuccess = () => {
		setView('list');
		setPage(1);
	};

	return (
		<>
			<Header heading={__('Custom Post Types', 'content-forge')} />
			<div className="cforge-bg-white cforge-min-h-screen">
				{view === 'list' ? (
					<>
						{notice && (
							<div className={`cforge-mb-4 cforge-p-3 cforge-rounded cforge-text-white ${notice.status === 'success' ? 'cforge-bg-green-500' : 'cforge-bg-red-500'}`}>
								{notice.message}
							</div>
						)}
						<ListView
							items={items}
							loading={loading}
							error={error}
							page={page}
							totalPages={totalPages}
							columns={[
								{ key: 'title', label: __('Title', 'content-forge') },
								{ key: 'author', label: __('Author', 'content-forge') },
								{ key: 'type', label: __('Type', 'content-forge') },
								{ key: 'date', label: __('Date', 'content-forge') },
							]}
							renderRow={(item) => (
								<>
									<td
										className="cforge-whitespace-nowrap cforge-py-4 cforge-pl-4 cforge-pr-3 cforge-text-sm cforge-font-medium cforge-text-gray-900 sm:cforge-pl-6 cforge-cursor-pointer cforge-underline cforge-text-blue-700 hover:cforge-text-blue-900"
										onClick={() => {
											const editUrl = `${window.location.origin}/wp-admin/post.php?post=${item.ID}&action=edit`;
											window.open(editUrl, '_blank');
										}}
										title={__('Edit this item', 'content-forge')}
									>
										{item.title}
									</td>
									<td className="cforge-whitespace-nowrap cforge-px-3 cforge-py-4 cforge-text-sm cforge-text-gray-500">{item.author}</td>
									<td className="cforge-whitespace-nowrap cforge-px-3 cforge-py-4 cforge-text-sm cforge-text-gray-500">{item.type}</td>
									<td className="cforge-whitespace-nowrap cforge-px-3 cforge-py-4 cforge-text-sm cforge-text-gray-500">{item.date}</td>
								</>
							)}
							actions={(item, onDelete, deletingItem, itemId) => (
								<button
									onClick={() => onDelete(itemId)}
									disabled={deletingItem === itemId}
									className="cforge-text-red-600 hover:cforge-text-red-800 cforge-p-1 cforge-rounded hover:cforge-bg-red-50"
									title={__('Delete', 'content-forge')}
								>
									{deletingItem === itemId ? (
										<span className="cforge-text-xs">{__('...', 'content-forge')}</span>
									) : (
										<svg className="cforge-w-4 cforge-h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
											<path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
										</svg>
									)}
								</button>
							)}
							onAddNew={() => setView('add')}
							onPageChange={handlePageChange}
							onDelete={handleDelete}
							onDeleteAll={handleDeleteAll}
							deleting={deleting}
							title={__('Custom Post Types', 'content-forge')}
							description={__('A list of all generated custom post type items including title, author, type and date.', 'content-forge')}
						/>
					</>
				) : (
					<AddNewView onCancel={() => setView('list')} onSuccess={handleSuccess} />
				)}
			</div>
		</>
	);
}

const container = document.getElementById('cforge-cpt-app');
if (container) {
	const { createRoot } = require('react-dom/client');
	const root = createRoot(container);
	root.render(<CptApp />);
}
