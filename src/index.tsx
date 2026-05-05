import type { PluginFactory } from '@obieg-zero/sdk'

type StoreProduct = {
  id: string; name: string; description: string;
  price: number; priceFormatted: string; buyUrl: string; pluginId: string
}

const STORE_URL = 'https://obieg-zero-store.gotoreadyai.workers.dev'

const productsPromise = fetch(`${STORE_URL}/products`)
  .then(r => r.json() as Promise<StoreProduct[]>).catch(() => [] as StoreProduct[])

const stripHtml = (html: string) => html.replace(/<[^>]*>/g, '')

const plugin: PluginFactory = ({ React, ui, icons, store, sdk }) => {
  const { useState, useEffect, useMemo } = React

  function Center() {
    const plugins = sdk.getAllPlugins()
    const [installed, setInstalled] = useState<{ spec: string; label: string }[]>([])
    const [products, setProducts] = useState<StoreProduct[]>([])
    const [search, setSearch] = useState('')
    const [licensedProducts, setLicensedProducts] = useState<Set<string>>(new Set())
    const [activating, setActivating] = useState(false)
    const [versionSpec, setVersionSpec] = useState<string | null>(null)
    const [versions, setVersions] = useState<string[]>([])
    const [loadingVersions, setLoadingVersions] = useState(false)

    const reload = () => sdk.getInstalledPlugins().then(setInstalled)

    useEffect(() => { reload() }, [])
    useEffect(() => { productsPromise.then(setProducts) }, [])

    useEffect(() => {
      const auth = sdk.getStoreAuth()
      if (!auth?.licenseKey) return
      fetch(`${STORE_URL}/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ licenseKey: auth.licenseKey }),
      }).then(r => r.json()).then((d: any) => {
        if (d.productId) setLicensedProducts(prev => new Set([...prev, d.productId]))
      }).catch(() => sdk.log('Nie udalo sie zweryfikowac licencji', 'error'))
    }, [])

    useEffect(() => {
      const params = new URLSearchParams(window.location.search)
      const productId = params.get('product_id')
      const checkoutId = params.get('checkout_id')
      if (!productId || !checkoutId) return
      window.history.replaceState({}, '', window.location.pathname)
      sdk.setStoreAuth({ licenseKey: checkoutId })
      setLicensedProducts(prev => new Set([...prev, productId]))
      setActivating(true)
      installSpec(`store://${productId}`)
        .then(() => sdk.log('Plugin zainstalowany po zakupie', 'ok'))
        .catch(() => sdk.log('Blad instalacji po zakupie', 'error'))
        .finally(() => setActivating(false))
    }, [])

    const installedSpecs = useMemo(() => new Set(installed.map(p => p.spec)), [installed])

    const filtered = useMemo(() => {
      if (!search.trim() || search.includes('/')) return []
      const q = search.toLowerCase()
      return products.filter(p =>
        !installedSpecs.has(`store://${p.id}`) && (
          p.name.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          p.pluginId.toLowerCase().includes(q)
        )
      )
    }, [products, search, installedSpecs])

    async function installSpec(s: string) {
      s = s.trim()
      if (!s) return
      sdk.useHostStore.setState({ progress: true })
      try {
        const productId = s.startsWith('store://') ? s.slice(8) : null
        const product = productId ? (await productsPromise).find(p => p.id === productId) : null
        await sdk.installPlugin(s, product?.name)
        await reload()
        sdk.log('Zainstalowano: ' + s, 'ok')
      } finally {
        sdk.useHostStore.setState({ progress: false })
      }
    }

    async function uninstallSpec(spec: string) {
      await sdk.uninstallPlugin(spec)
      await reload()
      sdk.log('Odinstalowano — przeladuj strone aby zakonczyc', 'ok')
    }

    async function fetchVersions(spec: string) {
      const repo = spec.split('@')[0]
      if (!repo.includes('/')) return
      setVersionSpec(spec)
      setLoadingVersions(true)
      setVersions([])
      try {
        const tags: string[] = await fetch(`${STORE_URL}/tags/${repo}`).then(r => r.json())
        setVersions(tags)
      } catch { sdk.log('Nie udalo sie pobrac wersji', 'error') }
      finally { setLoadingVersions(false) }
    }

    async function changeVersion(oldSpec: string, tag: string) {
      const newSpec = `${oldSpec.split('@')[0]}@${tag}`
      await sdk.uninstallPlugin(oldSpec)
      await sdk.installPlugin(newSpec)
      await reload()
      setVersionSpec(null)
      sdk.log(`Zmieniono na ${newSpec} — przeladuj strone`, 'ok')
    }

    async function buyPlugin(p: StoreProduct) {
      try {
        const res = await fetch(`${STORE_URL}/checkout`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ productId: p.id, successUrl: window.location.origin + window.location.pathname }),
        })
        const data = await res.json() as { checkoutUrl?: string; error?: string }
        if (data.checkoutUrl) window.location.href = data.checkoutUrl
        else sdk.log(data.error || 'Blad tworzenia platnosci', 'error')
      } catch {
        sdk.log('Blad polaczenia ze sklepem', 'error')
      }
    }

    function pluginAction(p: StoreProduct) {
      const spec = `store://${p.id}`
      const isInstalled = installedSpecs.has(spec)
      const isLoaded = plugins.some(pl => pl.id === p.pluginId)

      if (isInstalled || isLoaded) return <ui.Row>
        {licensedProducts.has(p.id) && <ui.Badge color="success">Licencja</ui.Badge>}
        <ui.Badge>Zainstalowany</ui.Badge>
        {isInstalled && <ui.Button color="error" size="xs" outline onClick={() => uninstallSpec(spec)}>Odinstaluj</ui.Button>}
      </ui.Row>

      if (licensedProducts.has(p.id)) return <ui.Row>
        <ui.Badge color="success">Licencja</ui.Badge>
        <ui.Button size="xs" onClick={() => installSpec(spec)}>Dodaj</ui.Button>
      </ui.Row>

      if (p.price === 0) return <ui.Button size="xs" onClick={() => installSpec(spec)}>Dodaj</ui.Button>
      return <ui.Button size="xs" onClick={() => buyPlugin(p)}>Kup {p.priceFormatted}</ui.Button>
    }

    return (
      <ui.Page>
        <ui.Card title={activating ? 'Aktywacja zakupu...' : 'Dodaj nowy plugin'}>
          <ui.Row>
            <ui.Input
              placeholder="Szukaj pluginu..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && search.includes('/')) installSpec(search) }}
            />
            {search.includes('/') && <ui.Button onClick={() => installSpec(search)}>Zainstaluj</ui.Button>}
          </ui.Row>
          <ui.Stack>
            {filtered.map(p =>
              <ui.ListItem key={p.id}
                label={p.name}
                detail={stripHtml(p.description) + (p.price > 0 ? ' · ' + p.priceFormatted : ' · Darmowy')}
                action={pluginAction(p)}
              />
            )}
          </ui.Stack>
        </ui.Card>

        {installed.length > 0 && (
          <ui.Card title="Zainstalowane pluginy">
            <ui.Stack>
              {installed.map(p => {
                const isGh = p.spec.includes('/') && !p.spec.startsWith('store://')
                const pluginDef = plugins.find(pl => pl.id === p.spec.replace(/^store:\/\//, '').split('@')[0].split('/').pop())
                const ver = pluginDef?.version
                const detail = [ver && `v${ver}`, isGh && (p.spec.split('@')[1] ?? 'main')].filter(Boolean).join(' · ')
                return (
                  <React.Fragment key={p.spec}>
                    <ui.ListItem
                      label={p.label}
                      detail={detail || undefined}
                      action={<ui.Row>
                        {isGh && <ui.Button size="xs" outline onClick={() => versionSpec === p.spec ? setVersionSpec(null) : fetchVersions(p.spec)}>Zmien wersje</ui.Button>}
                        <ui.Button color="error" size="xs" outline onClick={() => uninstallSpec(p.spec)}>Odinstaluj</ui.Button>
                      </ui.Row>}
                    />
                    {versionSpec === p.spec && (
                      <ui.Row>
                        {loadingVersions ? <span>Ladowanie...</span> : versions.length === 0 ? <span>Brak tagow</span> : (
                          <select onChange={e => e.target.value && changeVersion(p.spec, e.target.value)} style={{ padding: '4px 8px' }}>
                            <option value="">Wybierz wersje...</option>
                            <option value="main">main (najnowsza)</option>
                            {versions.map((v: string) => <option key={v} value={v}>{v}</option>)}
                          </select>
                        )}
                      </ui.Row>
                    )}
                  </React.Fragment>
                )
              })}
            </ui.Stack>
          </ui.Card>
        )}
      </ui.Page>
    )
  }

  sdk.registerView('manager.center', { slot: 'center', component: Center })

  return {
    id: 'plugin-manager',
    label: 'Pluginy',
    version: '0.7.0',
    description: 'Sklep pluginow',
    icon: icons.Package,
  }
}

export default plugin
