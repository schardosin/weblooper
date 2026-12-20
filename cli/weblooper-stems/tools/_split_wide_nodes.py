"""WebGPU allows ≤10 storage buffers per shader: split wide Concat/Split nodes into trees."""
import onnx, numpy as np
from onnx import helper, numpy_helper
from pathlib import Path
P=str(Path(__file__).resolve().parents[3] / 'public/models/guitar-lead-rhythm/lead_rhythm_core.onnx')
m=onnx.load(P,load_external_data=False)
consts={n.output[0]:numpy_helper.to_array(n.attribute[0].t) for n in m.graph.node if n.op_type=='Constant' and n.attribute[0].name=='value'}
for i in m.graph.initializer:
    if i.data_location!=onnx.TensorProto.EXTERNAL: consts[i.name]=numpy_helper.to_array(i)
G=6
new=[]; uid=[0]
def name(base): uid[0]+=1; return f'{base}__t{uid[0]}'
for n in m.graph.node:
    if n.op_type=='Concat' and len(n.input)>G:
        axis=helper.get_attribute_value(n.attribute[0]); ins=list(n.input)
        while len(ins)>G:
            nxt=[]
            for k in range(0,len(ins),G):
                grp=ins[k:k+G]
                if len(grp)==1: nxt.append(grp[0]); continue
                o=name(n.output[0]); new.append(helper.make_node('Concat',grp,[o],name=name(n.name),axis=axis)); nxt.append(o)
            ins=nxt
        new.append(helper.make_node('Concat',ins,list(n.output),name=n.name,axis=axis))
    elif n.op_type=='Split' and len(n.output)>G:
        axis=[helper.get_attribute_value(a) for a in n.attribute if a.name=='axis'][0]
        sizes=[int(v) for v in consts[n.input[1]]]
        outs=list(n.output)
        def split(src, idx):
            # idx: list of output indices covered by src
            if len(idx)<=G:
                c=name('split_sizes'); new.append(helper.make_node('Constant',[],[c],value=numpy_helper.from_array(np.array([sizes[i] for i in idx],np.int64))))
                new.append(helper.make_node('Split',[src,c],[outs[i] for i in idx],name=name(n.name),axis=axis)); return
            per=-(-len(idx)//G); groups=[idx[k:k+per] for k in range(0,len(idx),per)]
            mids=[name(n.name+'_mid') for _ in groups]
            c=name('split_sizes'); new.append(helper.make_node('Constant',[],[c],value=numpy_helper.from_array(np.array([sum(sizes[i] for i in g) for g in groups],np.int64))))
            new.append(helper.make_node('Split',[src,c],mids,name=name(n.name),axis=axis))
            for g,mid in zip(groups,mids):
                if len(g)==1:
                    new.append(helper.make_node('Identity',[mid],[outs[g[0]]],name=name(n.name)))
                else: split(mid,g)
        split(n.input[0], list(range(len(outs))))
    else:
        new.append(n)
del m.graph.node[:]; m.graph.node.extend(new)
import collections
print('max io', max(len(n.input)+len(n.output) for n in m.graph.node), collections.Counter(n.op_type for n in m.graph.node if len(n.input)+len(n.output)>6))
onnx.save(m,P)
